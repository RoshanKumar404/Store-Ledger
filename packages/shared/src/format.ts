/**
 * Shared Pure-Integer Formatters, Escapers & Bill HTML Renderer (§SH-05)
 * Single source of truth across mobile UI, PDF bills, and CSV exports.
 */

export type BillWidth = 'MM80' | 'A4';

export interface BillProfileData {
  name: string;
  address?: string | null;
  phone?: string | null;
  gstin?: string | null;
  bill_footer?: string | null;
  bill_show_staff?: boolean;
  bill_width?: BillWidth;
}

export interface BillItemData {
  name: string;
  qtyMilli: number;
  unit: string;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface BillRenderData {
  billNo: string;
  soldAt: number;
  payment: 'CASH' | 'UPI' | 'CREDIT' | string;
  totalPaise: number;
  customerName?: string | null;
  customerPhone?: string | null;
  customerNo?: string | null;
  staffName?: string | null;
  cancelled?: boolean;
  items: BillItemData[];
}

/**
 * Formats integer paise into ₹X.XX without floating-point arithmetic.
 */
export function formatMoney(paise: number): string {
  const truncated = Math.trunc(paise);
  const negative = truncated < 0;
  const abs = Math.abs(truncated);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const remStr = rem < 10 ? `0${rem}` : String(rem);
  return `${negative ? '-' : ''}₹${rupees}.${remStr}`;
}

/**
 * Formats integer paise as plain decimal string (no currency symbol) for numeric CSV columns.
 */
export function formatMoneyPlain(paise: number): string {
  const truncated = Math.trunc(paise);
  const negative = truncated < 0;
  const abs = Math.abs(truncated);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const remStr = rem < 10 ? `0${rem}` : String(rem);
  return `${negative ? '-' : ''}${rupees}.${remStr}`;
}

/**
 * Formats integer milli-units without floating-point arithmetic.
 * e.g. (250, 'kg') -> '0.250 kg', (2000, 'pc') -> '2 pc'
 */
export function formatQty(milli: number, unit: string): string {
  const truncated = Math.trunc(milli);
  const negative = truncated < 0;
  const abs = Math.abs(truncated);
  const whole = Math.floor(abs / 1000);
  const frac = abs % 1000;
  const sign = negative ? '-' : '';
  if (frac === 0) {
    return `${sign}${whole} ${unit}`;
  }
  const fracPadded = String(frac).padStart(3, '0');
  return `${sign}${whole}.${fracPadded} ${unit}`;
}

/**
 * Formats an epoch timestamp (ms) in IST (+05:30).
 */
export function formatDateTimeIst(epochMs: number): string {
  const istMs = epochMs + 19_800_000;
  const d = new Date(istMs);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[d.getUTCMonth()] ?? 'Jan';
  const year = d.getUTCFullYear();
  let hours = d.getUTCHours();
  const minutes = String(d.getUTCMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${day} ${month} ${year}, ${hours}:${minutes} ${ampm} IST`;
}

/**
 * Formats an epoch timestamp (ms) as YYYY-MM-DD in IST (+05:30) for CSV exports.
 */
export function formatDateIsoIst(epochMs: number): string {
  const istMs = epochMs + 19_800_000;
  const d = new Date(istMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Escapes HTML special characters so untrusted user input renders as inert text.
 */
export function escapeHtml(text: string | null | undefined): string {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\//g, '&#x2F;');
}

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet formula injection (§7.3 rule 4).
 */
export function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '""';
  let str = String(value);
  if (
    typeof value === 'string' &&
    str.length > 0 &&
    (str[0] === '=' || str[0] === '+' || str[0] === '-' || str[0] === '@' || str[0] === '\t' || str[0] === '\r')
  ) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Renders a self-contained HTML bill/cash memo for 80mm thermal or A4 print/PDF (§4.2).
 * Never includes cost, profit, flags, or review status.
 */
export function renderBillHtml(
  bill: BillRenderData,
  profile: BillProfileData,
  width: BillWidth = profile.bill_width ?? 'MM80',
): string {
  const pageCss =
    width === 'A4'
      ? '@page { size: A4; margin: 16mm; } body { max-width: 720px; margin: 0 auto; font-size: 13px; }'
      : '@page { size: 80mm auto; margin: 4mm; } body { max-width: 72mm; margin: 0 auto; font-size: 12px; }';

  const paymentLabel =
    bill.payment === 'CREDIT'
      ? 'Credit (Udhaar)'
      : bill.payment === 'UPI'
        ? 'UPI'
        : 'Cash';

  const itemsRows = bill.items
    .map(
      (it) => `
      <tr>
        <td class="item-name">${escapeHtml(it.name)}</td>
        <td class="num">${escapeHtml(formatQty(it.qtyMilli, it.unit))}</td>
        <td class="num">${escapeHtml(formatMoney(it.unitPricePaise))}</td>
        <td class="num bold">${escapeHtml(formatMoney(it.lineTotalPaise))}</td>
      </tr>`,
    )
    .join('');

  const customerBlock = bill.customerName
    ? `<div class="meta-row"><span>Customer:</span><span>${escapeHtml(bill.customerName)}${bill.customerNo ? ` (${escapeHtml(bill.customerNo)})` : ''}${bill.customerPhone ? ` · ${escapeHtml(bill.customerPhone)}` : ''}</span></div>`
    : '<div class="meta-row"><span>Customer:</span><span>Walk-in</span></div>';

  const staffBlock =
    profile.bill_show_staff && bill.staffName
      ? `<div class="meta-row"><span>Served by:</span><span>${escapeHtml(bill.staffName)}</span></div>`
      : '';

  const cancelledWatermark = bill.cancelled
    ? '<div class="watermark">CANCELLED</div>'
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Bill ${escapeHtml(bill.billNo)}</title>
  <style>
    ${pageCss}
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0F172A; position: relative; padding: 8px; }
    .header { text-align: center; border-bottom: 1px dashed #94A3B8; padding-bottom: 8px; margin-bottom: 8px; }
    .shop-name { font-size: 1.25em; font-weight: 800; margin: 0; }
    .shop-sub { font-size: 0.9em; color: #475569; margin: 2px 0; }
    .doc-title { font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; margin-top: 6px; font-size: 0.95em; }
    .meta { border-bottom: 1px dashed #94A3B8; padding-bottom: 6px; margin-bottom: 8px; }
    .meta-row { display: flex; justify-content: space-between; gap: 8px; margin: 2px 0; font-size: 0.9em; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
    th { text-align: left; border-bottom: 1px solid #CBD5E1; padding: 4px 2px; font-size: 0.85em; color: #475569; }
    th.num, td.num { text-align: right; white-space: nowrap; }
    td { padding: 4px 2px; border-bottom: 1px dotted #E2E8F0; vertical-align: top; }
    .bold { font-weight: 700; }
    .totals { border-top: 1px solid #0F172A; padding-top: 6px; margin-top: 4px; }
    .grand-total { display: flex; justify-content: space-between; font-size: 1.15em; font-weight: 800; margin-bottom: 4px; }
    .footer { text-align: center; margin-top: 12px; padding-top: 8px; border-top: 1px dashed #94A3B8; color: #475569; font-size: 0.85em; }
    .watermark { position: fixed; top: 38%; left: 10%; right: 10%; text-align: center; font-size: 2.5em; font-weight: 900; color: rgba(220, 38, 38, 0.25); transform: rotate(-25deg); border: 4px solid rgba(220, 38, 38, 0.25); padding: 6px; pointer-events: none; }
  </style>
</head>
<body>
  ${cancelledWatermark}
  <div class="header">
    <p class="shop-name">${escapeHtml(profile.name)}</p>
    ${profile.address ? `<p class="shop-sub">${escapeHtml(profile.address)}</p>` : ''}
    ${profile.phone ? `<p class="shop-sub">Ph: ${escapeHtml(profile.phone)}</p>` : ''}
    ${profile.gstin ? `<p class="shop-sub">GSTIN: ${escapeHtml(profile.gstin)}</p>` : ''}
    <div class="doc-title">Bill / Cash Memo</div>
  </div>
  <div class="meta">
    <div class="meta-row"><span>Bill No:</span><span class="bold">${escapeHtml(bill.billNo)}</span></div>
    <div class="meta-row"><span>Date:</span><span>${escapeHtml(formatDateTimeIst(bill.soldAt))}</span></div>
    ${customerBlock}
    ${staffBlock}
  </div>
  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th class="num">Qty</th>
        <th class="num">Rate</th>
        <th class="num">Amt</th>
      </tr>
    </thead>
    <tbody>
      ${itemsRows}
    </tbody>
  </table>
  <div class="totals">
    <div class="grand-total">
      <span>Total</span>
      <span>${escapeHtml(formatMoney(bill.totalPaise))}</span>
    </div>
    <div class="meta-row"><span>Payment Mode:</span><span class="bold">${escapeHtml(paymentLabel)}</span></div>
    ${bill.payment === 'CREDIT' ? `<div class="meta-row"><span>Amount on Credit:</span><span class="bold">${escapeHtml(formatMoney(bill.totalPaise))}</span></div>` : ''}
    ${bill.staffName ? `<div class="meta-row"><span>Served by:</span><span class="bold">${escapeHtml(bill.staffName)}</span></div>` : ''}
  </div>
  <div class="footer">
    ${escapeHtml(profile.bill_footer || 'Thank you, visit again!')}
  </div>
</body>
</html>`;
}

/**
 * Checks whether an epoch timestamp (in IST UTC+5:30) falls inside office hours [startHHMM, endHHMM].
 * Returns true if either bound is unset/null. Supports overnight shifts (start > end).
 */
export function isWithinOfficeHours(
  nowMs: number,
  startHHMM?: string | null,
  endHHMM?: string | null,
): boolean {
  if (!startHHMM || !endHHMM) return true;
  const parseMins = (s: string): number | null => {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s.trim());
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  const start = parseMins(startHHMM);
  const end = parseMins(endHHMM);
  if (start === null || end === null) return true;

  const ist = new Date(nowMs + 19_800_000);
  const nowMins = ist.getUTCHours() * 60 + ist.getUTCMinutes();

  if (start <= end) {
    return nowMins >= start && nowMins <= end;
  }
  return nowMins >= start || nowMins <= end;
}
