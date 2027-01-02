import * as FileSystem from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import {
  renderBillHtml,
  csvCell,
  formatMoneyPlain,
  formatQty,
  formatDateIsoIst,
  type BillProfileData,
  type BillRenderData,
} from '@kirana/shared';
import type { AppDatabase } from '../db/database';
import {
  getShopProfileRow,
  getSaleReviewDecision,
  getUserDirectoryName,
  queryExportBillsChunk,
  queryExportBillItemsChunk,
  queryExportPurchasesRows,
} from '../db/v31-queries';
import { generateUuid } from '../db/utils/id-generator';
import { useSessionStore } from '../store/session.store';

export type ExportDataset = 'BILLS' | 'BILL_ITEMS' | 'UDHAAR' | 'STOCK' | 'EXPENSES' | 'PURCHASES';

export async function getLocalShopProfile(db: AppDatabase): Promise<BillProfileData> {
  const row = await getShopProfileRow(db);

  if (row) {
    return {
      name: row.name,
      address: row.address,
      phone: row.phone,
      gstin: row.gstin,
      bill_footer: row.bill_footer,
      bill_show_staff: Boolean(row.bill_show_staff),
      bill_width: row.bill_width === 'A4' ? 'A4' : 'MM80',
    };
  }

  const shop = useSessionStore.getState().shop;
  return {
    name: shop?.name || 'Kirana Store',
    bill_footer: 'Thank you, visit again!',
    bill_show_staff: true,
    bill_width: 'MM80',
  };
}

export async function buildBillRenderData(db: AppDatabase, saleId: string): Promise<BillRenderData | null> {
  const sale = await db.sales.findById(saleId);
  if (!sale) return null;

  const [products, customer, reviewDecision, dirStaffName] = await Promise.all([
    db.products.findAllWithStock().catch(() => []),
    sale.customer_id ? db.customers.findById(sale.customer_id).catch(() => null) : Promise.resolve(null),
    getSaleReviewDecision(db, saleId),
    getUserDirectoryName(db, sale.created_by),
  ]);

  let staffName = dirStaffName;
  if (!staffName) {
    const currentUser = useSessionStore.getState().user;
    if (currentUser && (!sale.created_by || sale.created_by === currentUser.id)) {
      const roleLabel =
        currentUser.role === 'OWNER'
          ? 'Owner'
          : currentUser.role === 'SALESMAN'
            ? 'Salesman'
            : 'Storeman';
      const display = currentUser.name || currentUser.username || currentUser.email || '';
      staffName = display ? `${roleLabel} / ${display}` : roleLabel;
    }
  }

  const prodMap = new Map(products.map((p) => [p.id, p]));

  return {
    billNo: sale.bill_no || `#${sale.id.slice(0, 8).toUpperCase()}`,
    soldAt: sale.sold_at,
    payment: sale.payment,
    totalPaise: sale.total_paise,
    customerName: customer?.name ?? null,
    customerPhone: customer?.phone ?? null,
    customerNo: customer?.customer_no ?? null,
    staffName,
    cancelled: reviewDecision === 'VOIDED',
    items: sale.items.map((it) => {
      const p = prodMap.get(it.product_id);
      const baseUnit = p?.unit || 'pc';
      const factorMilli = it.unit_factor_milli ?? 1000;
      const unitLabel =
        it.unit_name && factorMilli > 1000
          ? `${it.unit_name} (${Number((factorMilli / 1000).toFixed(3))} ${baseUnit})`
          : it.unit_name || baseUnit;
      return {
        name: p?.name || `Item #${it.product_id.slice(0, 6)}`,
        qtyMilli: it.qty_milli,
        unit: unitLabel,
        unitPricePaise: it.unit_price_paise,
        lineTotalPaise: it.line_total_paise,
      };
    }),
  };
}

export async function shareBillPdf(bill: BillRenderData, profile: BillProfileData): Promise<void> {
  const html = renderBillHtml(bill, profile, profile.bill_width ?? 'MM80');
  const { uri } = await Print.printToFileAsync({ html });
  const canShare = await Sharing.isAvailableAsync();
  if (canShare) {
    const cleanBillNo = bill.billNo.replace(/[^a-zA-Z0-9_-]/g, '');
    const cleanCustomer = bill.customerName
      ? bill.customerName
          .trim()
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 32)
      : '';
    const fileName = cleanCustomer
      ? `${cleanCustomer}_${cleanBillNo || 'Bill'}.pdf`
      : `Bill_${cleanBillNo || Date.now()}.pdf`;
    let shareUri = uri;
    if (FileSystem.cacheDirectory) {
      const targetUri = `${FileSystem.cacheDirectory}${fileName}`;
      await FileSystem.copyAsync({ from: uri, to: targetUri }).catch(() => {});
      const info = await FileSystem.getInfoAsync(targetUri).catch(() => null);
      if (info?.exists) {
        shareUri = targetUri;
      }
    }
    await Sharing.shareAsync(shareUri, {
      mimeType: 'application/pdf',
      dialogTitle: `Share Bill ${bill.billNo}`,
      UTI: 'com.adobe.pdf',
    });
  }
}

export async function printBill(bill: BillRenderData, profile: BillProfileData): Promise<void> {
  const html = renderBillHtml(bill, profile, profile.bill_width ?? 'MM80');
  await Print.printAsync({ html });
}

export async function cleanupExportCache(): Promise<void> {
  try {
    const dir = FileSystem.cacheDirectory;
    if (!dir) return;
    const files = await FileSystem.readDirectoryAsync(dir);
    for (const file of files) {
      if (file.startsWith('export_') && file.endsWith('.csv')) {
        await FileSystem.deleteAsync(`${dir}${file}`, { idempotent: true }).catch(() => {});
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

export async function exportDatasetCsv(
  db: AppDatabase,
  options: {
    dataset: ExportDataset;
    fromMs?: number | null;
    toMs?: number | null;
    onProgress?: (rowsWritten: number) => void;
    shouldCancel?: () => boolean;
  },
): Promise<{ uri: string; rowCount: number; cancelled: boolean }> {
  const { dataset, fromMs, toMs, onProgress, shouldCancel } = options;
  const dir = FileSystem.cacheDirectory;
  if (!dir) throw new Error('Cache directory unavailable on this device.');

  const fileUri = `${dir}export_${dataset.toLowerCase()}_${Date.now()}.csv`;
  const lines: string[] = [];
  let rowCount = 0;

  const CHUNK_SIZE = 500;
  let offset = 0;

  const dateFilter = (col: string) => {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (fromMs) {
      clauses.push(`${col} >= ?`);
      params.push(fromMs);
    }
    if (toMs) {
      clauses.push(`${col} <= ?`);
      params.push(toMs);
    }
    return { where: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '', params };
  };

  if (dataset === 'BILLS') {
    lines.push(['Bill No', 'Date (IST)', 'Customer', 'Customer Code', 'Payment', 'Total (INR)', 'Status'].map(csvCell).join(','));
    const df = dateFilter('s.sold_at');
    while (true) {
      if (shouldCancel?.()) return { uri: fileUri, rowCount, cancelled: true };
      const rows = await queryExportBillsChunk(db, df.where, df.params, CHUNK_SIZE, offset);
      if (rows.length === 0) break;
      for (const r of rows) {
        lines.push([
          csvCell(r.bill_no || r.id.slice(0, 8)),
          csvCell(formatDateIsoIst(r.sold_at)),
          csvCell(r.customer_name || 'Walk-in'),
          csvCell(r.customer_no || ''),
          csvCell(r.payment),
          formatMoneyPlain(r.total_paise),
          csvCell(r.decision === 'VOIDED' ? 'CANCELLED' : 'ACTIVE'),
        ].join(','));
      }
      rowCount += rows.length;
      offset += rows.length;
      onProgress?.(rowCount);
      if (rows.length < CHUNK_SIZE) break;
    }
  } else if (dataset === 'BILL_ITEMS') {
    lines.push(['Bill No', 'Date (IST)', 'Item', 'Qty', 'Rate (INR)', 'Line Total (INR)'].map(csvCell).join(','));
    const df = dateFilter('s.sold_at');
    while (true) {
      if (shouldCancel?.()) return { uri: fileUri, rowCount, cancelled: true };
      const rows = await queryExportBillItemsChunk(db, df.where, df.params, CHUNK_SIZE, offset);
      if (rows.length === 0) break;
      for (const r of rows) {
        lines.push([
          csvCell(r.bill_no || r.sale_id.slice(0, 8)),
          csvCell(formatDateIsoIst(r.sold_at)),
          csvCell(r.product_name),
          csvCell(formatQty(r.qty_milli, r.unit)),
          formatMoneyPlain(r.unit_price_paise),
          formatMoneyPlain(r.line_total_paise),
        ].join(','));
      }
      rowCount += rows.length;
      offset += rows.length;
      onProgress?.(rowCount);
      if (rows.length < CHUNK_SIZE) break;
    }
  } else if (dataset === 'UDHAAR') {
    lines.push(['Customer Code', 'Name', 'Phone', 'Outstanding Udhaar (INR)'].map(csvCell).join(','));
    const customers = await db.customers.findAllWithBalance();
    for (const c of customers) {
      if (shouldCancel?.()) return { uri: fileUri, rowCount, cancelled: true };
      lines.push([
        csvCell(c.customer_no || ''),
        csvCell(c.name),
        csvCell(c.phone || ''),
        formatMoneyPlain(c.owed_paise),
      ].join(','));
    }
    rowCount = customers.length;
    onProgress?.(rowCount);
  } else if (dataset === 'STOCK') {
    lines.push(['Item', 'Unit', 'Selling Price (INR)', 'Current Stock', 'Low Stock Threshold'].map(csvCell).join(','));
    const products = await db.products.findAllWithStock();
    for (const p of products) {
      if (shouldCancel?.()) return { uri: fileUri, rowCount, cancelled: true };
      lines.push([
        csvCell(p.name),
        csvCell(p.unit),
        formatMoneyPlain(p.price_paise),
        csvCell(formatQty(p.stock_milli, p.unit)),
        csvCell(formatQty(p.low_stock_milli, p.unit)),
      ].join(','));
    }
    rowCount = products.length;
    onProgress?.(rowCount);
  } else if (dataset === 'EXPENSES') {
    lines.push(['Date (IST)', 'Category', 'Title', 'Payment Mode', 'Amount (INR)'].map(csvCell).join(','));
    const expenses = await db.expenses.list({ limit: 5000 });
    for (const e of expenses) {
      if (fromMs && e.created_at < fromMs) continue;
      if (toMs && e.created_at > toMs) continue;
      lines.push([
        csvCell(formatDateIsoIst(e.created_at)),
        csvCell(e.category),
        csvCell(e.title),
        csvCell(e.payment_mode),
        formatMoneyPlain(e.amount_paise),
      ].join(','));
      rowCount++;
    }
    onProgress?.(rowCount);
  } else if (dataset === 'PURCHASES') {
    lines.push(['Date (IST)', 'Supplier', 'Invoice Ref', 'Total (INR)'].map(csvCell).join(','));
    const rows = await queryExportPurchasesRows(db);
    for (const r of rows) {
      if (fromMs && r.purchased_at < fromMs) continue;
      if (toMs && r.purchased_at > toMs) continue;
      lines.push([
        csvCell(formatDateIsoIst(r.purchased_at)),
        csvCell(r.supplier_name || 'Supplier'),
        csvCell(r.invoice_ref || ''),
        formatMoneyPlain(r.total_paise),
      ].join(','));
      rowCount++;
    }
    onProgress?.(rowCount);
  }

  // Write UTF-8 BOM + CRLF lines
  const csvContent = `\uFEFF${lines.join('\r\n')}`;
  await FileSystem.writeAsStringAsync(fileUri, csvContent, { encoding: FileSystem.EncodingType.UTF8 });

  // Enqueue EXPORT_LOG op (owner only)
  const opId = generateUuid();
  await db.outbox.enqueue({
    op_id: opId,
    type: 'EXPORT_LOG',
    payload: {
      id: generateUuid(),
      dataset,
      from_ms: fromMs ?? null,
      to_ms: toMs ?? null,
      row_count: rowCount,
      exported_at: Date.now(),
    },
  });

  return { uri: fileUri, rowCount, cancelled: false };
}
