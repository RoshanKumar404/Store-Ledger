import type { AppDatabase } from './database';

export interface LocalShopProfileRow {
  name: string;
  address: string | null;
  phone: string | null;
  gstin: string | null;
  bill_footer: string | null;
  bill_show_staff: number;
  bill_width: string;
  office_start_time: string | null;
  office_end_time: string | null;
}

export async function getShopProfileRow(db: AppDatabase): Promise<LocalShopProfileRow | null> {
  return await db.driver
    .getFirstAsync<LocalShopProfileRow>(
      `SELECT name, address, phone, gstin, bill_footer, bill_show_staff, bill_width, office_start_time, office_end_time FROM shop_profile LIMIT 1;`,
    )
    .catch(() => null);
}

export async function upsertShopProfileRow(
  db: AppDatabase,
  shopId: string,
  profile: {
    name: string;
    address: string | null;
    phone: string | null;
    gstin: string | null;
    bill_footer: string | null;
    bill_show_staff: boolean;
    bill_width: 'MM80' | 'A4';
    office_start_time?: string | null;
    office_end_time?: string | null;
  },
): Promise<void> {
  await db.driver.runAsync(
    `INSERT INTO shop_profile (id, name, address, phone, gstin, bill_footer, bill_show_staff, bill_width, office_start_time, office_end_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       address = excluded.address,
       phone = excluded.phone,
       gstin = excluded.gstin,
       bill_footer = excluded.bill_footer,
       bill_show_staff = excluded.bill_show_staff,
       bill_width = excluded.bill_width,
       office_start_time = excluded.office_start_time,
       office_end_time = excluded.office_end_time;`,
    [
      shopId,
      profile.name,
      profile.address,
      profile.phone,
      profile.gstin,
      profile.bill_footer,
      profile.bill_show_staff ? 1 : 0,
      profile.bill_width,
      profile.office_start_time ?? null,
      profile.office_end_time ?? null,
    ],
  );
}

export async function getSaleReviewDecision(db: AppDatabase, saleId: string): Promise<string | null> {
  const row = await db.driver
    .getFirstAsync<{ decision: string }>(`SELECT decision FROM sale_review WHERE sale_id = ?;`, [saleId])
    .catch(() => null);
  return row?.decision ?? null;
}

export async function getUserDirectoryName(db: AppDatabase, userId: string): Promise<string | null> {
  const row = await db.driver
    .getFirstAsync<{ display_name: string | null; name: string | null; role: string | null }>(
      `SELECT display_name, name, role FROM user_directory WHERE id = ?;`,
      [userId],
    )
    .catch(() => null);
  if (!row) return null;
  const label = row.display_name || row.name;
  const roleLabel =
    row.role === 'OWNER' ? 'Owner' : row.role === 'SALESMAN' ? 'Salesman' : row.role === 'STOREMAN' ? 'Storeman' : null;
  if (roleLabel && label) return `${roleLabel} / ${label}`;
  return label || roleLabel;
}

export async function queryExportBillsChunk(
  db: AppDatabase,
  whereClause: string,
  params: unknown[],
  limit: number,
  offset: number,
) {
  return await db.driver.getAllAsync<{
    id: string;
    bill_no: string | null;
    sold_at: number;
    customer_name: string | null;
    customer_no: string | null;
    payment: string;
    total_paise: number;
    decision: string | null;
  }>(
    `SELECT s.id, s.bill_no, s.sold_at, c.name AS customer_name, c.customer_no, s.payment, s.total_paise, r.decision
     FROM sale s
     LEFT JOIN customer c ON c.id = s.customer_id
     LEFT JOIN sale_review r ON r.sale_id = s.id
     ${whereClause}
     ORDER BY s.sold_at DESC
     LIMIT ? OFFSET ?;`,
    [...params, limit, offset],
  );
}

export async function queryExportBillItemsChunk(
  db: AppDatabase,
  whereClause: string,
  params: unknown[],
  limit: number,
  offset: number,
) {
  return await db.driver.getAllAsync<{
    sale_id: string;
    bill_no: string | null;
    sold_at: number;
    product_name: string;
    unit: string;
    qty_milli: number;
    unit_price_paise: number;
    line_total_paise: number;
  }>(
    `SELECT s.id AS sale_id, s.bill_no, s.sold_at, p.name AS product_name, p.unit, i.qty_milli, i.unit_price_paise, i.line_total_paise
     FROM sale_item i
     JOIN sale s ON s.id = i.sale_id
     JOIN product p ON p.id = i.product_id
     ${whereClause}
     ORDER BY s.sold_at DESC
     LIMIT ? OFFSET ?;`,
    [...params, limit, offset],
  );
}

export async function queryExportPurchasesRows(db: AppDatabase) {
  return await db.driver
    .getAllAsync<{
      purchased_at: number;
      supplier_name: string | null;
      invoice_ref: string | null;
      total_paise: number;
    }>(
      `SELECT p.purchased_at, s.name AS supplier_name, p.invoice_ref, p.total_paise
       FROM purchase p
       LEFT JOIN supplier s ON s.id = p.supplier_id
       ORDER BY p.purchased_at DESC;`,
    )
    .catch(() => []);
}
