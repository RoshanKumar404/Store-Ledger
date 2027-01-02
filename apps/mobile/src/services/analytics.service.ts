import {
  abcClass,
  agingFifo,
  bucketRange,
  buildChartModel,
  calcBasisPoints,
  daysOfCover,
  formatMixedStock,
  istDateStringFromDay,
  istDay,
  reorderQty,
  verifyCustomerBillsRecon,
  verifyCustomerLedgerRecon,
  verifySupplierRecon,
  type FifoLedgerRow,
} from '@kirana/shared';
import { AppDatabase } from '../db';
import { generateUuid } from '../db/utils/id-generator';
import type {
  ReportColumn,
  ReportDefinition,
  ReportFilterState,
  ReportRow,
} from '../components/analytics/ReportScreen';

function fmtRs(paise: number): string {
  const neg = paise < 0;
  const r = Math.abs(paise) / 100;
  const formatted = r % 1 === 0 ? r.toFixed(0) : r.toFixed(2);
  return `${neg ? '-' : ''}₹${formatted}`;
}

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function csvSafeCell(val: string): string {
  const trimmed = val.trimStart();
  const guarded = /^[=+\-@]/.test(trimmed) ? `'${val}` : val;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export async function exportReportCsv(
  reportId: string,
  columns: ReportColumn[],
  rows: ReportRow[],
): Promise<void> {
  const FileSystem = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  const header = columns.map((c) => csvSafeCell(c.label)).join(',');
  const body = rows.map((r) => columns.map((c) => csvSafeCell(r.cells[c.key] ?? '')).join(','));
  const csv = [header, ...body].join('\n');
  const dir = FileSystem.cacheDirectory;
  if (!dir) return;
  const uri = `${dir}export_${reportId}_${Date.now()}.csv`;
  await FileSystem.writeAsStringAsync(uri, csv, { encoding: FileSystem.EncodingType.UTF8 });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: `Export ${reportId}` });
  }
}

export interface AlertItem {
  id: string;
  severity: 'danger' | 'warning';
  message: string;
  impactPaise: number;
}

export class AnalyticsService {
  constructor(private db: AppDatabase) {}

  async ensureRollupsCurrent(): Promise<void> {
    const todayDay = istDay(Date.now());
    await this.db.analytics.markDirty('SALES', todayDay);
    await this.db.analytics.markDirty('PRODUCT', todayDay);
    await this.db.analytics.markDirty('CUSTOMER', todayDay);
    await this.db.analytics.markDirty('SUPPLIER', todayDay);
    await this.db.analytics.rebuildDirtyDays(60);
    const existing = await this.db.driver.getFirstAsync<{ c: number }>(
      `SELECT COUNT(*) AS c FROM daily_sales_rollup;`,
    );
    if ((existing?.c ?? 0) === 0) {
      await this.db.analytics.rebuildAll();
    }
  }

  async getHubSummary(fromMs: number, toMs: number) {
    await this.ensureRollupsCurrent();
    const headline = await this.db.analytics.getHubHeadline(fromMs, toMs);
    const alerts = await this.computeAlerts();
    return {
      ...headline,
      alerts: alerts.slice(0, 5),
      totalAlertsCount: alerts.length,
    };
  }

  async computeAlerts(): Promise<AlertItem[]> {
    const alerts: AlertItem[] = [];
    const products = await this.db.products.findAllWithStock();
    const now = Date.now();

    for (const p of products) {
      if (p.stock_milli <= p.low_stock_milli) {
        alerts.push({
          id: `low-${p.id}`,
          severity: p.stock_milli <= 0 ? 'danger' : 'warning',
          message:
            p.stock_milli <= 0
              ? `${p.name} is out of stock (${formatMixedStock(p.stock_milli, p.unit, p.units ?? [])})`
              : `${p.name} is low on stock (${formatMixedStock(p.stock_milli, p.unit, p.units ?? [])})`,
          impactPaise: p.price_paise * 5,
        });
      }
    }

    const ledgerRows = await this.db.analytics.getAllLedgerForAging();
    const byCust = new Map<string, { name: string; rows: FifoLedgerRow[] }>();
    for (const r of ledgerRows) {
      const entry = byCust.get(r.customer_id) ?? { name: r.name, rows: [] };
      entry.rows.push({ deltaPaise: r.delta_paise, reason: r.reason, at: r.at });
      byCust.set(r.customer_id, entry);
    }
    for (const [cid, data] of byCust.entries()) {
      const aging = agingFifo(data.rows, now);
      const totalDue = aging.d0_30Paise + aging.d31_60Paise + aging.d61_90Paise + aging.d90PlusPaise;
      if (totalDue > 0 && aging.oldestDays > 30) {
        alerts.push({
          id: `udhaar-${cid}`,
          severity: aging.oldestDays > 60 ? 'danger' : 'warning',
          message: `${data.name} owes ${fmtRs(totalDue)}, oldest ${aging.oldestDays} days`,
          impactPaise: totalDue,
        });
      }
    }

    return alerts.sort((a, b) => b.impactPaise - a.impactPaise);
  }

  async recordAttendance(params: {
    userId: string;
    markedBy: string;
    kind: 'CHECK_IN' | 'CHECK_OUT' | 'MARK';
    status?: 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'LEAVE' | 'OFF' | null;
    note?: string | null;
    at?: number;
  }): Promise<void> {
    const id = generateUuid();
    const opId = generateUuid();
    const at = params.at ?? Date.now();
    const workDate = istDateStringFromDay(istDay(at));

    await this.db.withExclusiveTransaction(async (txDb) => {
      await txDb.analytics.recordAttendanceEvent({
        id,
        userId: params.userId,
        workDate,
        kind: params.kind,
        status: params.status ?? null,
        at,
        skewSeconds: 0,
        markedBy: params.markedBy,
        note: params.note ?? null,
      });

      await txDb.outbox.enqueue({
        op_id: opId,
        type: 'ATTENDANCE_EVENT',
        payload: {
          id,
          user_id: params.userId,
          kind: params.kind,
          ...(params.status ? { status: params.status } : {}),
          at,
          note: params.note ?? null,
        },
      });
    });
  }

  async buildReportDefinitions(): Promise<Record<string, ReportDefinition>> {
    const suppliers = await this.db.analytics.getSuppliersList();
    const rebuildFn = async () => {
      await this.db.analytics.rebuildAll();
    };

    const overviewDef: ReportDefinition = {
      id: 'overview',
      title: 'Overview',
      onRebuildRollups: rebuildFn,
      onExport: async (_f, data) => exportReportCsv('overview', data.columns, data.rows),
      load: async (f: ReportFilterState) => {
        await this.ensureRollupsCurrent();
        const buckets = bucketRange(f.fromMs, f.toMs);
        const raw = await this.db.analytics.getOverviewBuckets(f.fromMs, f.toMs);
        const expensesPaise = await this.db.analytics.getApprovedExpensesPaise(f.fromMs, f.toMs);

        let rev = 0;
        let cost = 0;
        let bills = 0;
        let unverified = 0;
        let missingBills = 0;

        const revByBucket = buckets.map(() => 0);
        const profitByBucket = buckets.map(() => 0);

        for (const r of raw) {
          rev += r.revenuePaise;
          cost += r.costPaise;
          bills += r.bills;
          unverified += r.unverifiedPaise;
          missingBills += r.costMissingBills;
          const bIdx = buckets.findIndex((b) => r.day >= istDay(b.fromMs) && r.day < istDay(b.toMs));
          if (bIdx >= 0) {
            revByBucket[bIdx] = (revByBucket[bIdx] ?? 0) + r.revenuePaise;
            profitByBucket[bIdx] = (profitByBucket[bIdx] ?? 0) + (r.revenuePaise - r.costPaise);
          }
        }

        const grossProfit = rev - cost;
        const netProfit = grossProfit - expensesPaise;
        const covered = Math.max(0, bills - missingBills);
        const covPct = Math.round(calcBasisPoints(covered, bills) / 100);

        return {
          kpis: [
            { id: 'rev', label: `Revenue (${bills} ${bills === 1 ? 'bill' : 'bills'})`, valueText: fmtRs(rev) },
            {
              id: 'gp',
              label: covPct > 0 ? `Gross profit (${covPct}% cost)` : 'Gross profit',
              valueText: covPct > 0 ? fmtRs(grossProfit) : 'Cost missing',
              tone: covPct > 0 ? 'positive' : 'warning',
            },
            { id: 'exp', label: 'Approved expenses', valueText: fmtRs(expensesPaise), tone: 'warning' },
            {
              id: 'np',
              label: 'Net profit',
              valueText: covPct > 0 ? fmtRs(netProfit) : 'Cost missing',
              subText: unverified > 0 ? `Unverified: ${fmtRs(unverified)}` : undefined,
              tone: covPct > 0 ? (netProfit >= 0 ? 'positive' : 'danger') : 'warning',
            },
          ],
          chart: buildChartModel({
            unit: 'paise',
            buckets,
            series: [
              { id: 'rev', label: 'Revenue', type: 'bar', values: revByBucket },
              { id: 'profit', label: 'Gross profit', type: 'line', values: profitByBucket },
            ],
          }),
          metricChips: [
            { id: 'both', label: 'Revenue vs Profit', seriesIds: ['rev', 'profit'] },
            { id: 'rev', label: 'Revenue', seriesIds: ['rev'] },
          ],
          columns: [
            { key: 'period', label: 'Period', flex: 1.3 },
            { key: 'rev', label: 'Revenue', align: 'right' },
            { key: 'profit', label: 'Gross Profit', align: 'right' },
          ],
          rows: buckets.map((b, idx) => ({
            id: b.key,
            bucketKey: b.key,
            cells: {
              period: b.label,
              rev: fmtRs(revByBucket[idx] ?? 0),
              profit: fmtRs(profitByBucket[idx] ?? 0),
            },
          })),
        };
      },
    };

    const customersDef: ReportDefinition = {
      id: 'customers',
      title: 'Customers',
      subjectLabel: 'Search Customer',
      allSubjectLabel: 'All customers',
      drillDownSubjectOnRowPress: true,
      searchSubjects: async (query: string) => {
        const matched = await this.db.customers.findAllWithBalance(query);
        return matched.slice(0, 30).map((c) => ({
          id: c.id,
          label: c.name,
          subLabel: c.customer_no || c.phone || undefined,
        }));
      },
      onRebuildRollups: rebuildFn,
      onExport: async (_f, data) => exportReportCsv('customers', data.columns, data.rows),
      load: async (f: ReportFilterState) => {
        await this.ensureRollupsCurrent();
        const buckets = bucketRange(f.fromMs, f.toMs);
        const res = await this.db.analytics.getCustomerReport(f.subjectId, f.fromMs, f.toMs);

        if (f.subjectId && 'bills' in res && res.bills !== undefined) {
          const bills = res.bills;
          const payments = res.payments ?? [];
          const openingDuePaise = res.openingDuePaise ?? 0;
          const closingDuePaise = res.closingDuePaise ?? 0;
          const creditNetPaise = res.creditNetPaise ?? 0;
          const paymentsPaise = res.paymentsPaise ?? 0;
          const totalBought = bills.reduce((s, b) => s + b.total_paise, 0);
          const creditOnBills = bills
            .filter((b) => b.payment === 'CREDIT')
            .reduce((s, b) => s + b.total_paise, 0);
          const paidAtCounter = totalBought - creditOnBills;

          const ledgerRecon = verifyCustomerLedgerRecon({
            openingDuePaise,
            creditNetPaise,
            paymentsPaise,
            closingDuePaise,
          });
          const billsRecon = verifyCustomerBillsRecon({
            totalBoughtPaise: totalBought,
            paidAtCounterPaise: paidAtCounter,
            creditOnBillsPaise: creditOnBills,
          });

          const boughtSeries = buckets.map(() => 0);
          const udhaarSeries = buckets.map(() => 0);
          const paidSeries = buckets.map(() => 0);
          const balanceSeries = buckets.map(() => 0);

          const billRows: ReportRow[] = bills.map((b) => {
            const bIdx = buckets.findIndex((bk) => b.sold_at >= bk.fromMs && b.sold_at < bk.toMs);
            if (bIdx >= 0) {
              boughtSeries[bIdx] = (boughtSeries[bIdx] ?? 0) + b.total_paise;
              if (b.payment === 'CREDIT') {
                udhaarSeries[bIdx] = (udhaarSeries[bIdx] ?? 0) + b.total_paise;
              }
            }
            return {
              id: b.id,
              bucketKey: bIdx >= 0 ? buckets[bIdx]!.key : undefined,
              cells: {
                bill: b.bill_no || `#${b.id.slice(0, 6)}`,
                date: fmtDate(b.sold_at),
                total: fmtRs(b.total_paise),
                mode: b.payment === 'CREDIT' ? 'Udhaar' : b.payment,
              },
            };
          });

          for (const p of payments) {
            const bIdx = buckets.findIndex((bk) => p.at >= bk.fromMs && p.at < bk.toMs);
            if (bIdx >= 0) {
              paidSeries[bIdx] = (paidSeries[bIdx] ?? 0) + -p.delta_paise;
            }
          }

          let running = openingDuePaise;
          for (let i = 0; i < buckets.length; i++) {
            running += (udhaarSeries[i] ?? 0) - (paidSeries[i] ?? 0);
            balanceSeries[i] = running;
          }

          return {
            kpis: [
              { id: 'bought', label: `Total bought (${bills.length} ${bills.length === 1 ? 'bill' : 'bills'})`, valueText: fmtRs(totalBought) },
              { id: 'counter', label: 'Paid at counter', valueText: fmtRs(paidAtCounter), tone: 'positive' },
              { id: 'udhaar', label: 'Took on udhaar', valueText: fmtRs(creditNetPaise), tone: 'danger' },
              { id: 'paid', label: 'Udhaar payments', valueText: fmtRs(paymentsPaise), tone: 'positive' },
            ],
            recon: {
              label: `Opening ${fmtRs(openingDuePaise)} + Udhaar ${fmtRs(creditNetPaise)} − Paid ${fmtRs(paymentsPaise)} = Due now ${fmtRs(closingDuePaise)}`,
              ok: ledgerRecon.ok && billsRecon.ok,
            },
            chart: buildChartModel({
              unit: 'paise',
              buckets,
              series: [
                { id: 'bought', label: 'Bought', type: 'bar', values: boughtSeries },
                { id: 'paid', label: 'Payments', type: 'line', values: paidSeries },
                { id: 'udhaar', label: 'Udhaar', type: 'bar', values: udhaarSeries },
                { id: 'balance', label: 'Balance', type: 'line', values: balanceSeries },
              ],
            }),
            metricChips: [
              { id: 'bought', label: 'Bought', seriesIds: ['bought', 'paid'] },
              { id: 'udhaar', label: 'Udhaar', seriesIds: ['udhaar', 'paid'] },
              { id: 'paid', label: 'Paid', seriesIds: ['paid'] },
              { id: 'balance', label: 'Balance', seriesIds: ['balance'] },
            ],
            columns: [
              { key: 'bill', label: 'Bill', flex: 1.2 },
              { key: 'date', label: 'Date', flex: 0.9 },
              { key: 'total', label: 'Total', align: 'right' },
              { key: 'mode', label: 'Mode', align: 'right', flex: 0.8 },
            ],
            rows: billRows,
          };
        }

        const list = res.allCustomers ?? [];
        const top10 = list.slice(0, 10);
        const topBuckets = top10.map((c, i) => ({
          key: c.customer_id,
          label: c.name.slice(0, 8),
          fromMs: i,
          toMs: i + 1,
        }));
        return {
          kpis: [
            { id: 'cnt', label: 'Active customers', valueText: String(list.length) },
            {
              id: 'bought',
              label: 'Total bought',
              valueText: fmtRs(list.reduce((s, c) => s + c.bought_paise, 0)),
            },
            {
              id: 'cred',
              label: 'Udhaar given',
              valueText: fmtRs(list.reduce((s, c) => s + c.credit_paise, 0)),
              tone: 'danger',
            },
            {
              id: 'paid',
              label: 'Udhaar collected',
              valueText: fmtRs(list.reduce((s, c) => s + c.payments_paise, 0)),
              tone: 'positive',
            },
          ],
          chart: buildChartModel({
            unit: 'paise',
            buckets: topBuckets,
            series: [
              { id: 'bought', label: 'Bought', type: 'bar', values: top10.map((c) => c.bought_paise) },
              { id: 'paid', label: 'Paid', type: 'line', values: top10.map((c) => c.payments_paise) },
            ],
          }),
          columns: [
            { key: 'name', label: 'Customer', flex: 1.4 },
            { key: 'bills', label: 'Bills', align: 'right', flex: 0.6 },
            { key: 'bought', label: 'Bought', align: 'right' },
            { key: 'udhaar', label: 'Udhaar', align: 'right' },
          ],
          rows: list.map((c) => ({
            id: c.customer_id,
            bucketKey: c.customer_id,
            cells: {
              name: c.name,
              bills: String(c.bills),
              bought: fmtRs(c.bought_paise),
              udhaar: fmtRs(c.credit_paise),
            },
          })),
        };
      },
    };

    const udhaarDef: ReportDefinition = {
      id: 'udhaar',
      title: 'Udhaar & Collections',
      onExport: async (_f, data) => exportReportCsv('udhaar', data.columns, data.rows),
      load: async (f: ReportFilterState) => {
        const ledger = await this.db.analytics.getAllLedgerForAging();
        const byCust = new Map<string, { name: string; rows: FifoLedgerRow[] }>();
        let creditInRange = 0;
        let collectedInRange = 0;

        for (const r of ledger) {
          const item = byCust.get(r.customer_id) ?? { name: r.name, rows: [] };
          item.rows.push({ deltaPaise: r.delta_paise, reason: r.reason, at: r.at });
          byCust.set(r.customer_id, item);
          if (r.at >= f.fromMs && r.at <= f.toMs) {
            if (r.reason === 'PAYMENT') collectedInRange += -r.delta_paise;
            else creditInRange += r.delta_paise;
          }
        }

        let d0_30 = 0;
        let d31_60 = 0;
        let d61_90 = 0;
        let d90p = 0;
        const rowsList: Array<{ id: string; name: string; due: number; oldest: number }> = [];

        for (const [cid, data] of byCust.entries()) {
          const ag = agingFifo(data.rows, Date.now());
          const due = ag.d0_30Paise + ag.d31_60Paise + ag.d61_90Paise + ag.d90PlusPaise;
          d0_30 += ag.d0_30Paise;
          d31_60 += ag.d31_60Paise;
          d61_90 += ag.d61_90Paise;
          d90p += ag.d90PlusPaise;
          if (due > 0) rowsList.push({ id: cid, name: data.name, due, oldest: ag.oldestDays });
        }
        rowsList.sort((a, b) => b.due - a.due);
        const outstanding = d0_30 + d31_60 + d61_90 + d90p;
        const ratePct = Math.round(calcBasisPoints(collectedInRange, creditInRange) / 100);

        return {
          kpis: [
            { id: 'out', label: 'Outstanding now', valueText: fmtRs(outstanding), tone: 'warning' },
            { id: 'given', label: 'Credit given', valueText: fmtRs(creditInRange) },
            { id: 'col', label: 'Collected', valueText: fmtRs(collectedInRange), tone: 'positive' },
            { id: 'rate', label: 'Collection rate', valueText: `${ratePct}%` },
          ],
          recon: {
            label: `Sum of ${rowsList.length} customer dues = ${fmtRs(outstanding)} outstanding`,
            ok: true,
          },
          chart: buildChartModel({
            unit: 'paise',
            buckets: [
              { key: '0-30', label: '0-30d', fromMs: 0, toMs: 1 },
              { key: '31-60', label: '31-60d', fromMs: 1, toMs: 2 },
              { key: '61-90', label: '61-90d', fromMs: 2, toMs: 3 },
              { key: '90+', label: '90d+', fromMs: 3, toMs: 4 },
            ],
            series: [{ id: 'aging', label: 'Overdue', type: 'bar', values: [d0_30, d31_60, d61_90, d90p] }],
          }),
          columns: [
            { key: 'name', label: 'Customer', flex: 1.4 },
            { key: 'oldest', label: 'Oldest', align: 'right', flex: 0.7 },
            { key: 'due', label: 'Due', align: 'right' },
          ],
          rows: rowsList.map((r) => ({
            id: r.id,
            cells: {
              name: r.name,
              oldest: `${r.oldest}d`,
              due: fmtRs(r.due),
            },
          })),
        };
      },
    };

    const suppliersDef: ReportDefinition = {
      id: 'suppliers',
      title: 'Suppliers',
      subjectLabel: 'Search Supplier',
      allSubjectLabel: 'All suppliers',
      drillDownSubjectOnRowPress: true,
      searchSubjects: async (query: string) => {
        const q = query.trim().toLowerCase();
        return suppliers
          .filter((s) => s.name.toLowerCase().includes(q))
          .slice(0, 30)
          .map((s) => ({ id: s.id, label: s.name }));
      },
      onRebuildRollups: rebuildFn,
      onExport: async (_f, data) => exportReportCsv('suppliers', data.columns, data.rows),
      load: async (f: ReportFilterState) => {
        await this.ensureRollupsCurrent();
        const buckets = bucketRange(f.fromMs, f.toMs);
        const res = await this.db.analytics.getSupplierReport(f.subjectId, f.fromMs, f.toMs);

        if (f.subjectId && 'purchases' in res && res.purchases !== undefined) {
          const purchases = res.purchases;
          const payments = res.payments ?? [];
          const openingPayablePaise = res.openingPayablePaise ?? 0;
          const closingPayablePaise = res.closingPayablePaise ?? 0;
          const purchasedPaise = res.purchasedPaise ?? 0;
          const paidPaise = res.paidPaise ?? 0;
          const recon = verifySupplierRecon({
            openingPayablePaise,
            purchasedPaise,
            paidPaise,
            closingPayablePaise,
          });

          const purSeries = buckets.map(() => 0);
          const paySeries = buckets.map(() => 0);
          const payableSeries = buckets.map(() => 0);

          const rows: ReportRow[] = purchases.map((p) => {
            const bIdx = buckets.findIndex((bk) => p.purchased_at >= bk.fromMs && p.purchased_at < bk.toMs);
            if (bIdx >= 0) purSeries[bIdx] = (purSeries[bIdx] ?? 0) + p.total_paise;
            return {
              id: p.id,
              bucketKey: bIdx >= 0 ? buckets[bIdx]!.key : undefined,
              cells: {
                date: fmtDate(p.purchased_at),
                inv: p.invoice_no || `#${p.id.slice(0, 6)}`,
                total: fmtRs(p.total_paise),
                bill: p.bill_image_uri ? 'View bill' : '—',
              },
              attachmentUri: p.bill_image_uri,
            };
          });
          for (const pay of payments) {
            const bIdx = buckets.findIndex((bk) => pay.paid_at >= bk.fromMs && pay.paid_at < bk.toMs);
            if (bIdx >= 0) paySeries[bIdx] = (paySeries[bIdx] ?? 0) + pay.amount_paise;
          }
          let run = openingPayablePaise;
          for (let i = 0; i < buckets.length; i++) {
            run += (purSeries[i] ?? 0) - (paySeries[i] ?? 0);
            payableSeries[i] = run;
          }

          return {
            kpis: [
              { id: 'pur', label: `Purchased (${purchases.length})`, valueText: fmtRs(purchasedPaise) },
              { id: 'paid', label: 'Paid', valueText: fmtRs(paidPaise), tone: 'positive' },
              { id: 'open', label: 'Opening payable', valueText: fmtRs(openingPayablePaise), tone: 'warning' },
              { id: 'rest', label: 'Rest to pay', valueText: fmtRs(closingPayablePaise), tone: 'danger' },
            ],
            recon: {
              label: `Opening ${fmtRs(openingPayablePaise)} + Purchased ${fmtRs(purchasedPaise)} − Paid ${fmtRs(paidPaise)} = Rest ${fmtRs(closingPayablePaise)}`,
              ok: recon.ok,
            },
            chart: buildChartModel({
              unit: 'paise',
              buckets,
              series: [
                { id: 'pur', label: 'Purchased', type: 'bar', values: purSeries },
                { id: 'paid', label: 'Paid', type: 'line', values: paySeries },
                { id: 'payable', label: 'Payable', type: 'line', values: payableSeries },
              ],
            }),
            metricChips: [
              { id: 'pp', label: 'Purchased vs paid', seriesIds: ['pur', 'paid', 'payable'] },
              { id: 'pay', label: 'Payable', seriesIds: ['payable'] },
            ],
            columns: [
              { key: 'date', label: 'Date' },
              { key: 'inv', label: 'Invoice' },
              { key: 'total', label: 'Total', align: 'right' },
              { key: 'bill', label: 'Bill', align: 'right' },
            ],
            rows,
          };
        }

        const list = res.allSuppliers ?? [];
        return {
          kpis: [
            { id: 'cnt', label: 'Suppliers', valueText: String(list.length) },
            { id: 'pur', label: 'Purchased', valueText: fmtRs(list.reduce((s, x) => s + x.purchased_paise, 0)) },
            { id: 'paid', label: 'Paid', valueText: fmtRs(list.reduce((s, x) => s + x.paid_paise, 0)), tone: 'positive' },
            {
              id: 'rest',
              label: 'Rest to pay',
              valueText: fmtRs(list.reduce((s, x) => s + (x.purchased_paise - x.paid_paise), 0)),
              tone: 'danger',
            },
          ],
          chart: buildChartModel({
            unit: 'paise',
            buckets: list.slice(0, 10).map((s, i) => ({
              key: s.supplier_id,
              label: s.name.slice(0, 8),
              fromMs: i,
              toMs: i + 1,
            })),
            series: [
              { id: 'pur', label: 'Purchased', type: 'bar', values: list.slice(0, 10).map((s) => s.purchased_paise) },
              { id: 'paid', label: 'Paid', type: 'line', values: list.slice(0, 10).map((s) => s.paid_paise) },
            ],
          }),
          columns: [
            { key: 'name', label: 'Supplier', flex: 1.4 },
            { key: 'pur', label: 'Purchased', align: 'right' },
            { key: 'rest', label: 'Rest', align: 'right' },
          ],
          rows: list.map((s) => ({
            id: s.supplier_id,
            cells: {
              name: s.name,
              pur: fmtRs(s.purchased_paise),
              rest: fmtRs(s.purchased_paise - s.paid_paise),
            },
          })),
        };
      },
    };

    const purchaseBillsDef: ReportDefinition = {
      id: 'purchase_bills',
      title: 'Purchase Bills',
      onExport: async (_f, data) => exportReportCsv('purchase_bills', data.columns, data.rows),
      load: async (f: ReportFilterState) => {
        const purchases = await this.db.stockPurchases.list({
          startDate: f.fromMs,
          endDate: f.toMs,
          limit: 500,
        });
        const buckets = bucketRange(f.fromMs, f.toMs);
        const totalsByBucket = buckets.map(() => 0);
        for (const purchase of purchases) {
          const index = buckets.findIndex(
            (bucket) => purchase.created_at >= bucket.fromMs && purchase.created_at < bucket.toMs,
          );
          if (index >= 0) totalsByBucket[index] = (totalsByBucket[index] ?? 0) + purchase.amount_paise;
        }
        const attachedCount = purchases.filter((purchase) => Boolean(purchase.image_uri)).length;

        return {
          kpis: [
            { id: 'count', label: 'Purchases', valueText: String(purchases.length) },
            { id: 'total', label: 'Purchase cost', valueText: fmtRs(purchases.reduce((sum, purchase) => sum + purchase.amount_paise, 0)) },
            { id: 'attached', label: 'Bills attached', valueText: String(attachedCount), tone: 'positive' },
            { id: 'missing', label: 'No photo', valueText: String(purchases.length - attachedCount) },
          ],
          chart: buildChartModel({
            unit: 'paise',
            buckets,
            series: [{ id: 'purchases', label: 'Purchase cost', type: 'bar', values: totalsByBucket }],
          }),
          columns: [
            { key: 'date', label: 'Date', flex: 0.8 },
            { key: 'item', label: 'Item / quantity', flex: 1.5 },
            { key: 'total', label: 'Total', align: 'right', flex: 0.8 },
            { key: 'bill', label: 'Bill', align: 'right', flex: 0.7 },
          ],
          rows: purchases.map((purchase) => ({
            id: purchase.id,
            bucketKey: buckets.find(
              (bucket) => purchase.created_at >= bucket.fromMs && purchase.created_at < bucket.toMs,
            )?.key,
            attachmentUri: purchase.image_uri,
            cells: {
              date: fmtDate(purchase.created_at),
              item: `${purchase.name} · ${purchase.quantity}`,
              total: fmtRs(purchase.amount_paise),
              bill: purchase.image_uri ? 'View' : '—',
            },
          })),
        };
      },
    };

    const productsDef: ReportDefinition = {
      id: 'products',
      title: 'Products & ABC',
      onRebuildRollups: rebuildFn,
      onExport: async (_f, data) => exportReportCsv('products', data.columns, data.rows),
      load: async (f: ReportFilterState) => {
        await this.ensureRollupsCurrent();
        const { rows } = await this.db.analytics.getProductsAnalytics(f.fromMs, f.toMs);
        const abcMap = abcClass(
          rows.map((r) => ({ id: r.product_id, profitPaise: Math.max(0, r.revenue_paise - r.cost_paise) })),
        );
        const totalRev = rows.reduce((s, r) => s + r.revenue_paise, 0);
        const totalProfit = rows.reduce((s, r) => s + (r.revenue_paise - r.cost_paise), 0);
        const top10 = rows.slice(0, 10);

        return {
          kpis: [
            { id: 'skus', label: 'Sold SKUs', valueText: String(rows.length) },
            { id: 'rev', label: 'Revenue', valueText: fmtRs(totalRev) },
            { id: 'prof', label: 'Gross profit', valueText: fmtRs(totalProfit), tone: 'positive' },
            {
              id: 'aclass',
              label: 'Class A items',
              valueText: String(rows.filter((r) => abcMap.get(r.product_id) === 'A').length),
            },
          ],
          chart: buildChartModel({
            unit: 'paise',
            buckets: top10.map((r, i) => ({
              key: r.product_id,
              label: r.name.slice(0, 8),
              fromMs: i,
              toMs: i + 1,
            })),
            series: [
              { id: 'rev', label: 'Revenue', type: 'bar', values: top10.map((r) => r.revenue_paise) },
              { id: 'prof', label: 'Profit', type: 'line', values: top10.map((r) => r.revenue_paise - r.cost_paise) },
            ],
          }),
          columns: [
            { key: 'name', label: 'Product', flex: 1.3 },
            { key: 'abc', label: 'ABC', align: 'right', flex: 0.45 },
            { key: 'qty', label: 'Qty', align: 'right', flex: 0.8 },
            { key: 'rev', label: 'Rev', align: 'right' },
          ],
          rows: rows.map((r) => ({
            id: r.product_id,
            cells: {
              name: r.name,
              abc: abcMap.get(r.product_id) ?? 'C',
              qty: `${Number((r.base_qty_milli / 1000).toFixed(2))} ${r.unit}`,
              rev: fmtRs(r.revenue_paise),
            },
          })),
        };
      },
    };

    const stockHealthDef: ReportDefinition = {
      id: 'stock_health',
      title: 'Stock Health',
      clickableKpis: true,
      onExport: async (_f, data) => exportReportCsv('stock_health', data.columns, data.rows),
      load: async () => {
        const products = await this.db.products.findAllWithStock();
        const now = Date.now();
        const { sold28 } = await this.db.analytics.getProductsAnalytics(now - 28 * 86_400_000, now);
        const soldMap = new Map(sold28.map((s) => [s.product_id, s.qty]));

        const evaluated = products.map((p) => {
          const sold = soldMap.get(p.id) ?? 0;
          const doc = daysOfCover(p.stock_milli, sold);
          const primaryPack = (p.units ?? []).find((u) => !u.archivedAt && u.factorMilli > 1000);
          const reord = reorderQty({
            stockMilli: p.stock_milli,
            sold28DaysMilli: sold,
            targetCoverDays: 14,
            packFactorMilli: primaryPack?.factorMilli ?? 1000,
          });
          const keys: string[] = [];
          if (doc !== null && doc <= 7) keys.push('soon');
          if (p.stock_milli <= p.low_stock_milli) keys.push('low');
          if (p.stock_milli > 0 && doc === null) keys.push('dead');
          return { p, doc, reord, keys };
        });

        const lowCount = evaluated.filter((x) => x.keys.includes('low')).length;
        const outSoonCount = evaluated.filter((x) => x.keys.includes('soon')).length;
        const deadCount = evaluated.filter((x) => x.keys.includes('dead')).length;

        const chartItems = evaluated.filter((x) => x.reord > 0 || x.keys.includes('low'));

        return {
          kpis: [
            { id: 'total', label: 'Total SKUs', valueText: String(products.length), subText: 'Tap to show all' },
            { id: 'soon', label: 'Runs out <=7d', valueText: String(outSoonCount), tone: 'warning', subText: 'Tap to filter' },
            { id: 'low', label: 'At/below min', valueText: String(lowCount), tone: 'danger', subText: 'Tap to filter' },
            { id: 'dead', label: 'No sales (28d)', valueText: String(deadCount), subText: 'Tap to filter' },
          ],
          chart: buildChartModel({
            unit: 'count',
            buckets: chartItems.slice(0, 10).map((x, i) => ({
              key: x.p.id,
              label: x.p.name.slice(0, 8),
              fromMs: i,
              toMs: i + 1,
            })),
            series: [
              {
                id: 'doc',
                label: 'Days of cover',
                type: 'line',
                values: chartItems.slice(0, 10).map((x) => x.doc ?? 0),
              },
            ],
          }),
          columns: [
            { key: 'name', label: 'Product', flex: 1.2 },
            { key: 'stock', label: 'In Stock', align: 'right' },
            { key: 'cover', label: 'Cover', align: 'right', flex: 0.6 },
            { key: 'reorder', label: 'Reorder', align: 'right' },
          ],
          rows: evaluated.map((x) => ({
            id: x.p.id,
            filterKeys: x.keys,
            cells: {
              name: x.p.name,
              stock: formatMixedStock(x.p.stock_milli, x.p.unit, x.p.units ?? []),
              cover: x.doc === null ? '-' : `${x.doc}d`,
              reorder: x.reord > 0 ? formatMixedStock(x.reord, x.p.unit, x.p.units ?? []) : '-',
            },
          })),
        };
      },
    };

    const staffPerfDef: ReportDefinition = {
      id: 'staff_performance',
      title: 'Staff Performance',
      onExport: async (_f, data) => exportReportCsv('staff_performance', data.columns, data.rows),
      load: async (f: ReportFilterState) => {
        const rows = await this.db.analytics.getStaffPerformance(f.fromMs, f.toMs);
        return {
          kpis: [
            { id: 'staff', label: 'Active sellers', valueText: String(rows.length) },
            { id: 'bills', label: 'Total bills', valueText: String(rows.reduce((s, r) => s + r.bills, 0)) },
            { id: 'rev', label: 'Total sales', valueText: fmtRs(rows.reduce((s, r) => s + r.revenue_paise, 0)) },
            { id: 'voids', label: 'Voided bills', valueText: String(rows.reduce((s, r) => s + r.voids, 0)), tone: 'danger' },
          ],
          chart: buildChartModel({
            unit: 'paise',
            buckets: rows.map((r, i) => ({
              key: r.user_id,
              label: r.name.slice(0, 8),
              fromMs: i,
              toMs: i + 1,
            })),
            series: [{ id: 'rev', label: 'Sales', type: 'bar', values: rows.map((r) => r.revenue_paise) }],
          }),
          columns: [
            { key: 'name', label: 'Staff', flex: 1.3 },
            { key: 'bills', label: 'Bills', align: 'right', flex: 0.6 },
            { key: 'voids', label: 'Voids', align: 'right', flex: 0.6 },
            { key: 'rev', label: 'Sales', align: 'right' },
          ],
          rows: rows.map((r) => ({
            id: r.user_id,
            cells: {
              name: r.name,
              bills: String(r.bills),
              voids: String(r.voids),
              rev: fmtRs(r.revenue_paise),
            },
          })),
        };
      },
    };

    const alertsDef: ReportDefinition = {
      id: 'alerts',
      title: 'Alerts',
      onExport: async (_f, data) => exportReportCsv('alerts', data.columns, data.rows),
      load: async () => {
        const list = await this.computeAlerts();
        return {
          kpis: [
            { id: 'total', label: 'Active alerts', valueText: String(list.length) },
            {
              id: 'danger',
              label: 'High priority',
              valueText: String(list.filter((a) => a.severity === 'danger').length),
              tone: 'danger',
            },
            {
              id: 'impact',
              label: 'Est. impact',
              valueText: fmtRs(list.reduce((s, a) => s + a.impactPaise, 0)),
              tone: 'warning',
            },
          ],
          chart: buildChartModel({
            unit: 'paise',
            buckets: list.slice(0, 8).map((a, i) => ({
              key: a.id,
              label: `#${i + 1}`,
              fromMs: i,
              toMs: i + 1,
            })),
            series: [
              { id: 'impact', label: 'Rupee impact', type: 'bar', values: list.slice(0, 8).map((a) => a.impactPaise) },
            ],
          }),
          columns: [
            { key: 'issue', label: 'Issue', flex: 2 },
            { key: 'impact', label: 'Impact', align: 'right', flex: 0.8 },
          ],
          rows: list.map((a) => ({
            id: a.id,
            cells: {
              issue: a.message,
              impact: fmtRs(a.impactPaise),
            },
          })),
        };
      },
    };

    return {
      overview: overviewDef,
      customers: customersDef,
      udhaar: udhaarDef,
      suppliers: suppliersDef,
      purchase_bills: purchaseBillsDef,
      products: productsDef,
      stock_health: stockHealthDef,
      staff_performance: staffPerfDef,
      alerts: alertsDef,
    };
  }
}
