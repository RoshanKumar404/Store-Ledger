import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  OP_TYPES,
  SYNC_STATUS,
  REJECT_REASON,
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  PushRequestSchema,
  PullQuerySchema,
  calculateLineTotal,
  calculateSaleTotal,
  calculateMovingAverageCost,
  toBaseMilli,
  istDay,
  istDateStringFromDay,
  can,
  type PushOp,
  type OpResult,
  type PullChange,
  type PullEntity,
} from '@kirana/shared';
import { authenticate } from '../middleware/auth.middleware.js';
import { withTransaction } from '../db/query.js';
import { buildAllowlistPatch } from '../db/patch-builder.js';
import { ValidationError, UpgradeRequiredError } from '../errors/app-error.js';
import { serializeEntityRow, type UserAuthContext } from '../sync/serializers.js';

const PRODUCT_ALLOWLIST: Record<string, string> = {
  name: 'name',
  price_paise: 'price_paise',
  low_stock_milli: 'low_stock_milli',
  barcode: 'barcode',
};

const CUSTOMER_ALLOWLIST: Record<string, string> = {
  name: 'name',
  phone: 'phone',
};

const SUPPLIER_ALLOWLIST: Record<string, string> = {
  name: 'name',
  phone: 'phone',
};

function hashPayload(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export async function appendChangeLog(
  client: PoolClient,
  shopId: string,
  entity: PullEntity,
  entityId: string,
  opId: string,
): Promise<number> {
  const seqRes = await client.query<{ last_seq: string }>(
    'UPDATE shop SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq',
    [shopId],
  );
  const nextSeq = Number(seqRes.rows[0]!.last_seq);

  await client.query(
    `INSERT INTO change_log (shop_id, seq, entity, entity_id, op_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [shopId, nextSeq, entity, entityId, opId],
  );

  return nextSeq;
}

async function updateStockLevelProjection(
  client: PoolClient,
  shopId: string,
  productId: string,
  deltaMilli: number,
  opId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO stock_level (shop_id, product_id, stock_milli)
     VALUES ($1, $2, $3)
     ON CONFLICT (shop_id, product_id)
     DO UPDATE SET stock_milli = stock_level.stock_milli + EXCLUDED.stock_milli`,
    [shopId, productId, deltaMilli],
  );
  await appendChangeLog(client, shopId, 'stock_level', productId, opId);
}

async function updateCustomerBalanceProjection(
  client: PoolClient,
  shopId: string,
  customerId: string,
  deltaPaise: number,
  opId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO customer_balance (shop_id, customer_id, owed_paise)
     VALUES ($1, $2, $3)
     ON CONFLICT (shop_id, customer_id)
     DO UPDATE SET owed_paise = customer_balance.owed_paise + EXCLUDED.owed_paise`,
    [shopId, customerId, deltaPaise],
  );
  await appendChangeLog(client, shopId, 'customer_balance', customerId, opId);
}

async function applyOp(
  client: PoolClient,
  user: UserAuthContext,
  op: PushOp,
  deviceId: string,
): Promise<OpResult> {
  const shopId = user.shopId;
  const userId = user.id;

  switch (op.type) {
    case OP_TYPES.PRODUCT_CREATE: {
      const p = op.payload;
      await client.query(
        `INSERT INTO product (id, shop_id, name, unit, price_paise, low_stock_milli, barcode)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [p.id, shopId, p.name, p.unit, p.price_paise, p.low_stock_milli, p.barcode ?? null],
      );
      await appendChangeLog(client, shopId, 'product', p.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.PRODUCT_PATCH: {
      const p = op.payload;
      const patch = buildAllowlistPatch(PRODUCT_ALLOWLIST, p.fields, 3);
      const res = await client.query(
        `UPDATE product SET ${patch.setClause} WHERE shop_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [shopId, p.id, ...patch.values],
      );
      if (res.rowCount === 0) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.CONSTRAINT };
      }
      await appendChangeLog(client, shopId, 'product', p.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.PRODUCT_DELETE: {
      await client.query(
        `UPDATE product SET deleted_at = now() WHERE shop_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [shopId, op.payload.id],
      );
      await appendChangeLog(client, shopId, 'product', op.payload.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.PRODUCT_UNIT_UPSERT: {
      const pu = op.payload;
      const existing = await client.query<{ factor_milli: number }>(
        'SELECT factor_milli FROM product_unit WHERE shop_id = $1 AND id = $2',
        [shopId, pu.id],
      );
      if (existing.rows[0] && existing.rows[0].factor_milli !== pu.factor_milli) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.CONSTRAINT };
      }
      await client.query(
        `INSERT INTO product_unit (id, shop_id, product_id, name, factor_milli, price_paise, barcode)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           price_paise = EXCLUDED.price_paise,
           barcode = EXCLUDED.barcode`,
        [pu.id, shopId, pu.product_id, pu.name, pu.factor_milli, pu.price_paise, pu.barcode ?? null],
      );
      await appendChangeLog(client, shopId, 'product_unit', pu.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.PRODUCT_UNIT_ARCHIVE: {
      const pa = op.payload;
      await client.query(
        `UPDATE product_unit SET archived_at = to_timestamp($3 / 1000.0)
         WHERE shop_id = $1 AND id = $2`,
        [shopId, pa.id, pa.archived_at],
      );
      await appendChangeLog(client, shopId, 'product_unit', pa.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.CUSTOMER_CREATE: {
      const c = op.payload;
      if (c.customer_no) {
        const devRes = await client.query<{ device_code: string; retired: boolean }>(
          'SELECT device_code, retired FROM device WHERE shop_id = $1 AND device_id = $2',
          [shopId, deviceId],
        );
        if (devRes.rows[0]) {
          if (devRes.rows[0].retired || !c.customer_no.startsWith(`${devRes.rows[0].device_code}-`)) {
            return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.FORBIDDEN };
          }
        }
        const dupCust = await client.query<{ id: string }>(
          'SELECT id FROM customer WHERE shop_id = $1 AND customer_no = $2 AND id != $3',
          [shopId, c.customer_no, c.id],
        );
        if (dupCust.rows.length > 0) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.CUSTOMER_NO_TAKEN };
        }
      }
      await client.query(
        `INSERT INTO customer (id, shop_id, customer_no, name, phone)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO NOTHING`,
        [c.id, shopId, c.customer_no ?? null, c.name, c.phone ?? null],
      );
      await appendChangeLog(client, shopId, 'customer', c.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.CUSTOMER_PATCH: {
      const c = op.payload;
      const patch = buildAllowlistPatch(CUSTOMER_ALLOWLIST, c.fields, 3);
      const res = await client.query(
        `UPDATE customer SET ${patch.setClause} WHERE shop_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [shopId, c.id, ...patch.values],
      );
      if (res.rowCount === 0) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.CONSTRAINT };
      }
      await appendChangeLog(client, shopId, 'customer', c.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.CUSTOMER_DELETE: {
      await client.query(
        `UPDATE customer SET deleted_at = now() WHERE shop_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [shopId, op.payload.id],
      );
      await appendChangeLog(client, shopId, 'customer', op.payload.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.CREATE_SALE: {
      const { sale, items, movements, ledger_entry } = op.payload;
      const expectedItems = items.map((item) => ({
        ...item,
        expectedTotal: calculateLineTotal(item.qty_milli, item.unit_price_paise),
      }));
      for (const item of expectedItems) {
        if (item.expectedTotal !== item.line_total_paise) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.TOTAL_MISMATCH };
        }
      }
      const expectedTotal = calculateSaleTotal(
        expectedItems.map((i) => ({ lineTotalPaise: i.expectedTotal })),
      );
      if (expectedTotal !== sale.total_paise) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.TOTAL_MISMATCH };
      }

      const expectedMovementByProduct = new Map<string, number>();
      for (const item of items) {
        let factorMilli = item.unit_factor_milli ?? 1000;
        if (item.unit_id) {
          const unitRes = await client.query<{
            product_id: string;
            factor_milli: number;
          }>(
            'SELECT product_id, factor_milli FROM product_unit WHERE shop_id = $1 AND id = $2',
            [shopId, item.unit_id],
          );
          const unitRow = unitRes.rows[0];
          if (!unitRow || unitRow.product_id !== item.product_id) {
            return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
          }
          if (item.unit_factor_milli !== undefined && item.unit_factor_milli !== unitRow.factor_milli) {
            return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
          }
          factorMilli = unitRow.factor_milli;
        }
        let baseQtyMilli: number;
        try {
          baseQtyMilli = toBaseMilli(item.qty_milli, factorMilli);
        } catch {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
        if (item.base_qty_milli !== undefined && item.base_qty_milli !== baseQtyMilli) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
        const productUnitRes = await client.query<{ unit: string }>(
          'SELECT unit FROM product WHERE shop_id = $1 AND id = $2',
          [shopId, item.product_id],
        );
        if (
          productUnitRes.rows[0] &&
          ['pc', 'pkt', 'box', 'bottle'].includes(productUnitRes.rows[0].unit) &&
          baseQtyMilli % 1000 !== 0
        ) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
        expectedMovementByProduct.set(
          item.product_id,
          (expectedMovementByProduct.get(item.product_id) ?? 0) + baseQtyMilli,
        );
      }
      const receivedMovementByProduct = new Map<string, number>();
      for (const movement of movements) {
        if (movement.reason !== 'SALE' || (movement.ref_id && movement.ref_id !== sale.id)) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
        receivedMovementByProduct.set(
          movement.product_id,
          (receivedMovementByProduct.get(movement.product_id) ?? 0) + movement.delta_milli,
        );
      }
      for (const productId of new Set([
        ...expectedMovementByProduct.keys(),
        ...receivedMovementByProduct.keys(),
      ])) {
        if (
          (receivedMovementByProduct.get(productId) ?? 0) !==
          -(expectedMovementByProduct.get(productId) ?? 0)
        ) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
      }

      // 0. Validate bill_no prefix & uniqueness (§BE-37)
      if (sale.bill_no) {
        const devRes = await client.query<{ device_code: string; retired: boolean }>(
          'SELECT device_code, retired FROM device WHERE shop_id = $1 AND device_id = $2',
          [shopId, deviceId],
        );
        if (devRes.rows[0]) {
          if (devRes.rows[0].retired || !sale.bill_no.startsWith(`${devRes.rows[0].device_code}-`)) {
            return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.FORBIDDEN };
          }
        }
        const dupBill = await client.query<{ id: string }>(
          'SELECT id FROM sale WHERE shop_id = $1 AND bill_no = $2 AND id != $3',
          [shopId, sale.bill_no, sale.id],
        );
        if (dupBill.rows.length > 0) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.BILL_NO_TAKEN };
        }
      }

      // 1. Insert sale first
      await client.query(
        `INSERT INTO sale (id, shop_id, bill_no, customer_id, created_by, total_paise, payment, sold_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0))`,
        [sale.id, shopId, sale.bill_no ?? null, sale.customer_id ?? null, userId, sale.total_paise, sale.payment, sale.sold_at],
      );
      await appendChangeLog(client, shopId, 'sale', sale.id, op.opId);

      // 2. Policy check: Price diff check (§BE-28)
      for (const item of items) {
        const prodRes = await client.query<{ price_paise: string }>(
          'SELECT price_paise FROM product WHERE shop_id = $1 AND id = $2',
          [shopId, item.product_id],
        );
        if (prodRes.rows[0]) {
          const catalogPrice = Number(prodRes.rows[0].price_paise);
          if (item.unit_price_paise < catalogPrice) {
            const maxDiscountPct = user.permissions.discount_max_pct ?? 0;
            const minAllowed = Math.round(catalogPrice * (1 - maxDiscountPct / 100));
            if (item.unit_price_paise < minAllowed) {
              await client.query(
                `INSERT INTO sale_flag (shop_id, sale_id, code, detail)
                 VALUES ($1, $2, 'PRICE_DIFF', $3)
                 ON CONFLICT (shop_id, sale_id, code) DO NOTHING`,
                [shopId, sale.id, `Sold at ${item.unit_price_paise} paise vs catalog ${catalogPrice} paise`],
              );
              await appendChangeLog(client, shopId, 'sale_flag', sale.id, op.opId);
            }
          }
        }
      }

      // 3. Policy check: Credit limit check (§BE-28)
      if (sale.payment === 'CREDIT' && sale.customer_id) {
        const balRes = await client.query<{ owed_paise: string }>(
          'SELECT owed_paise FROM customer_balance WHERE shop_id = $1 AND customer_id = $2',
          [shopId, sale.customer_id],
        );
        const currentDebt = Number(balRes.rows[0]?.owed_paise ?? 0);
        const newDebt = currentDebt + sale.total_paise;
        const creditLimit = user.permissions.credit_limit_paise ?? 0;
        if (creditLimit > 0 && newDebt > creditLimit) {
          await client.query(
            `INSERT INTO sale_flag (shop_id, sale_id, code, detail)
             VALUES ($1, $2, 'CREDIT_LIMIT', $3)
             ON CONFLICT (shop_id, sale_id, code) DO NOTHING`,
            [shopId, sale.id, `Debt ${newDebt} exceeds limit ${creditLimit}`],
          );
          await appendChangeLog(client, shopId, 'sale_flag', sale.id, op.opId);
        }
      }

      // Insert sale items and attach sale_item_cost (§BE-29)
      for (const item of items) {
        const factorMilli = item.unit_factor_milli ?? 1000;
        let computedBaseQty: number;
        try {
          computedBaseQty = toBaseMilli(item.qty_milli, factorMilli);
        } catch {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
        if (item.base_qty_milli !== undefined && item.base_qty_milli !== computedBaseQty) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
        await client.query(
          `INSERT INTO sale_item (
             id, shop_id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise,
             unit_id, unit_name, unit_factor_milli, base_qty_milli
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            item.id,
            shopId,
            sale.id,
            item.product_id,
            item.qty_milli,
            item.unit_price_paise,
            item.line_total_paise,
            item.unit_id ?? null,
            item.unit_name ?? '',
            factorMilli,
            computedBaseQty,
          ],
        );
        await appendChangeLog(client, shopId, 'sale_item', item.id, op.opId);

        // Attach cost if available
        const costRes = await client.query<{ avg_cost_paise: string }>(
          'SELECT avg_cost_paise FROM product_cost WHERE shop_id = $1 AND product_id = $2',
          [shopId, item.product_id],
        );
        if (costRes.rows[0]) {
          await client.query(
            `INSERT INTO sale_item_cost (shop_id, sale_item_id, unit_cost_paise)
             VALUES ($1, $2, $3)
             ON CONFLICT (shop_id, sale_item_id) DO NOTHING`,
            [shopId, item.id, Number(costRes.rows[0].avg_cost_paise)],
          );
          await appendChangeLog(client, shopId, 'sale_item_cost', item.id, op.opId);
        }
      }

      // Insert stock movements and update stock_level projection
      for (const mv of movements) {
        await client.query(
          `INSERT INTO stock_movement (id, shop_id, product_id, created_by, delta_milli, reason, ref_id, at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0))`,
          [mv.id, shopId, mv.product_id, userId, mv.delta_milli, mv.reason, mv.ref_id ?? sale.id, mv.at],
        );
        await appendChangeLog(client, shopId, 'stock_movement', mv.id, op.opId);
        await updateStockLevelProjection(client, shopId, mv.product_id, mv.delta_milli, op.opId);
      }

      // Insert ledger entry and update customer_balance projection
      if (ledger_entry) {
        await client.query(
          `INSERT INTO ledger_entry (id, shop_id, customer_id, created_by, delta_paise, reason, ref_id, at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0))`,
          [
            ledger_entry.id,
            shopId,
            ledger_entry.customer_id,
            userId,
            ledger_entry.delta_paise,
            ledger_entry.reason,
            ledger_entry.ref_id ?? sale.id,
            ledger_entry.at,
          ],
        );
        await appendChangeLog(client, shopId, 'ledger_entry', ledger_entry.id, op.opId);
        await updateCustomerBalanceProjection(
          client,
          shopId,
          ledger_entry.customer_id,
          ledger_entry.delta_paise,
          op.opId,
        );
      }

      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.ADD_STOCK: {
      const s = op.payload;
      let stockBeforeMilli = 0;
      let previousAverageCostPaise = 0;
      if (s.unit_cost_paise !== undefined) {
        const stockRes = await client.query<{ stock_milli: string }>(
          `SELECT COALESCE(SUM(m.delta_milli), 0) AS stock_milli
           FROM stock_movement m
           WHERE m.shop_id = $1 AND m.product_id = $2
             AND NOT EXISTS (
               SELECT 1 FROM movement_review r
               WHERE r.shop_id = m.shop_id AND r.movement_id = m.id AND r.decision = 'REJECTED'
             )`,
          [shopId, s.product_id],
        );
        stockBeforeMilli = Number(stockRes.rows[0]?.stock_milli ?? 0);
        const costRes = await client.query<{ avg_cost_paise: string }>(
          'SELECT avg_cost_paise FROM product_cost WHERE shop_id = $1 AND product_id = $2',
          [shopId, s.product_id],
        );
        previousAverageCostPaise = Number(costRes.rows[0]?.avg_cost_paise ?? 0);
      }
      if (s.entry_unit_id) {
        const unitRes = await client.query<{
          product_id: string;
          factor_milli: number;
          archived_at: Date | null;
        }>(
          'SELECT product_id, factor_milli, archived_at FROM product_unit WHERE shop_id = $1 AND id = $2',
          [shopId, s.entry_unit_id],
        );
        const unitRow = unitRes.rows[0];
        if (!unitRow || unitRow.product_id !== s.product_id || unitRow.archived_at !== null) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
        if (s.entry_factor_milli === undefined || s.entry_factor_milli !== unitRow.factor_milli) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
      }
      if (s.entry_qty_milli !== undefined && s.entry_factor_milli !== undefined) {
        let computedBase: number;
        try {
          computedBase = toBaseMilli(s.entry_qty_milli, s.entry_factor_milli);
        } catch {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
        if (s.delta_milli !== computedBase) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
      }
      const productUnitRes = await client.query<{ unit: string }>(
        'SELECT unit FROM product WHERE shop_id = $1 AND id = $2',
        [shopId, s.product_id],
      );
      if (
        productUnitRes.rows[0] &&
        ['pc', 'pkt', 'box', 'bottle'].includes(productUnitRes.rows[0].unit) &&
        s.delta_milli % 1000 !== 0
      ) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
      }
      await client.query(
        `INSERT INTO stock_movement (
           id, shop_id, product_id, created_by, delta_milli, reason, at,
           entry_unit_id, entry_unit_name, entry_factor_milli, entry_qty_milli
         )
         VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0), $8, $9, $10, $11)`,
        [
          s.id,
          shopId,
          s.product_id,
          userId,
          s.delta_milli,
          s.reason,
          s.at,
          s.entry_unit_id ?? null,
          s.entry_unit_name ?? null,
          s.entry_factor_milli ?? null,
          s.entry_qty_milli ?? null,
        ],
      );
      await appendChangeLog(client, shopId, 'stock_movement', s.id, op.opId);
      await updateStockLevelProjection(client, shopId, s.product_id, s.delta_milli, op.opId);
      if (s.unit_cost_paise !== undefined) {
        const averageCostPaise = calculateMovingAverageCost(
          stockBeforeMilli,
          previousAverageCostPaise,
          s.delta_milli,
          s.unit_cost_paise,
        );
        await client.query(
          `INSERT INTO product_cost (shop_id, product_id, avg_cost_paise, last_cost_paise)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (shop_id, product_id)
           DO UPDATE SET avg_cost_paise = EXCLUDED.avg_cost_paise,
                         last_cost_paise = EXCLUDED.last_cost_paise`,
          [shopId, s.product_id, averageCostPaise, s.unit_cost_paise],
        );
        await appendChangeLog(client, shopId, 'product_cost', s.product_id, op.opId);
      }
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.STOCK_COUNT: {
      const { productId, countedMilli } = op.payload;
      const productUnitRes = await client.query<{ unit: string }>(
        'SELECT unit FROM product WHERE shop_id = $1 AND id = $2',
        [shopId, productId],
      );
      if (
        productUnitRes.rows[0] &&
        ['pc', 'pkt', 'box', 'bottle'].includes(productUnitRes.rows[0].unit) &&
        countedMilli % 1000 !== 0
      ) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
      }
      const sumRes = await client.query<{ current_milli: string }>(
        `SELECT COALESCE(SUM(m.delta_milli), 0) AS current_milli
         FROM stock_movement m
         WHERE m.shop_id = $1 AND m.product_id = $2
           AND NOT EXISTS (
             SELECT 1 FROM movement_review r
             WHERE r.shop_id = m.shop_id AND r.movement_id = m.id AND r.decision = 'REJECTED'
           )`,
        [shopId, productId],
      );
      const currentMilli = Number(sumRes.rows[0]?.current_milli ?? 0);
      const deltaMilli = countedMilli - currentMilli;
      if (deltaMilli !== 0) {
        const movementId = op.payload.movementId ?? crypto.randomUUID();
        await client.query(
          `INSERT INTO stock_movement (id, shop_id, product_id, created_by, delta_milli, reason, at)
           VALUES ($1, $2, $3, $4, $5, 'COUNT', now())`,
          [movementId, shopId, productId, userId, deltaMilli],
        );
        await appendChangeLog(client, shopId, 'stock_movement', movementId, op.opId);
        await updateStockLevelProjection(client, shopId, productId, deltaMilli, op.opId);
      }
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.RECORD_PAYMENT: {
      const p = op.payload;
      const delta = -Math.abs(p.amount_paise);
      await client.query(
        `INSERT INTO ledger_entry (id, shop_id, customer_id, created_by, delta_paise, reason, ref_id, at)
         VALUES ($1, $2, $3, $4, $5, 'PAYMENT', $6, to_timestamp($7 / 1000.0))`,
        [p.id, shopId, p.customer_id, userId, delta, p.ref_id ?? null, p.at],
      );
      await appendChangeLog(client, shopId, 'ledger_entry', p.id, op.opId);
      await updateCustomerBalanceProjection(client, shopId, p.customer_id, delta, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.STOCK_REQUEST_CREATE: {
      const r = op.payload;
      await client.query(
        `INSERT INTO stock_request (
           id, shop_id, product_id, requested_by, delta_milli, reason, note, status, requested_at,
           entry_unit_id, entry_unit_name, entry_factor_milli, entry_qty_milli
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING', to_timestamp($8 / 1000.0), $9, $10, $11, $12)
         ON CONFLICT (id) DO NOTHING`,
        [
          r.id,
          shopId,
          r.product_id,
          userId,
          r.delta_milli,
          r.reason,
          r.note ?? null,
          r.requested_at,
          r.entry_unit_id ?? null,
          r.entry_unit_name ?? null,
          r.entry_factor_milli ?? null,
          r.entry_qty_milli ?? null,
        ],
      );
      await appendChangeLog(client, shopId, 'stock_request', r.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.STOCK_REQUEST_DECIDE: {
      const d = op.payload;
      const reqRes = await client.query<{
        id: string;
        product_id: string;
        delta_milli: string;
        reason: string;
        status: string;
        entry_unit_id: string | null;
        entry_unit_name: string | null;
        entry_factor_milli: number | null;
        entry_qty_milli: number | null;
      }>(
        `SELECT id, product_id, delta_milli, reason, status,
                entry_unit_id, entry_unit_name, entry_factor_milli, entry_qty_milli
         FROM stock_request
         WHERE shop_id = $1 AND id = $2 FOR UPDATE`,
        [shopId, d.request_id],
      );
      const reqRow = reqRes.rows[0];
      if (!reqRow) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.CONSTRAINT };
      }
      if (reqRow.status !== 'PENDING') {
        return { opId: op.opId, status: SYNC_STATUS.DUPLICATE };
      }
      if (d.purchase && ((d.approved_delta_milli ?? Number(reqRow.delta_milli)) <= 0 || reqRow.reason !== 'PURCHASE')) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.CONSTRAINT };
      }

      await client.query(
        `UPDATE stock_request
         SET status = $3, reviewed_by = $4, reviewed_at = to_timestamp($5 / 1000.0), review_note = $6,
             delta_milli = CASE WHEN $3 = 'APPROVED' THEN $7 ELSE delta_milli END,
             entry_unit_id = CASE WHEN $3 = 'APPROVED' AND $7 <> delta_milli THEN NULL ELSE entry_unit_id END,
             entry_unit_name = CASE WHEN $3 = 'APPROVED' AND $7 <> delta_milli THEN NULL ELSE entry_unit_name END,
             entry_factor_milli = CASE WHEN $3 = 'APPROVED' AND $7 <> delta_milli THEN NULL ELSE entry_factor_milli END,
             entry_qty_milli = CASE WHEN $3 = 'APPROVED' AND $7 <> delta_milli THEN NULL ELSE entry_qty_milli END
         WHERE shop_id = $1 AND id = $2`,
        [shopId, d.request_id, d.decision, userId, d.reviewed_at, d.review_note ?? null,
          d.approved_delta_milli ?? Number(reqRow.delta_milli)],
      );
      await appendChangeLog(client, shopId, 'stock_request', d.request_id, op.opId);

      if (d.decision === 'APPROVED') {
        const movementId = d.movement_id ?? crypto.randomUUID();
        const mappedReason =
          reqRow.reason === 'PURCHASE' || reqRow.reason === 'COUNT' ? reqRow.reason : 'ADJUSTMENT';

        await client.query(
          `INSERT INTO stock_movement (
             id, shop_id, product_id, created_by, delta_milli, reason, ref_id, at,
             entry_unit_id, entry_unit_name, entry_factor_milli, entry_qty_milli
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0), $9, $10, $11, $12)`,
          [
            movementId,
            shopId,
            reqRow.product_id,
            userId,
            d.approved_delta_milli ?? Number(reqRow.delta_milli),
            mappedReason,
            d.request_id,
            d.reviewed_at,
            (d.approved_delta_milli === undefined || d.approved_delta_milli === Number(reqRow.delta_milli)) ? reqRow.entry_unit_id ?? null : null,
            (d.approved_delta_milli === undefined || d.approved_delta_milli === Number(reqRow.delta_milli)) ? reqRow.entry_unit_name ?? null : null,
            (d.approved_delta_milli === undefined || d.approved_delta_milli === Number(reqRow.delta_milli)) ? reqRow.entry_factor_milli ?? null : null,
            (d.approved_delta_milli === undefined || d.approved_delta_milli === Number(reqRow.delta_milli)) ? reqRow.entry_qty_milli ?? null : null,
          ],
        );
        await appendChangeLog(client, shopId, 'stock_movement', movementId, op.opId);
        await updateStockLevelProjection(
          client,
          shopId,
          reqRow.product_id,
          d.approved_delta_milli ?? Number(reqRow.delta_milli),
          op.opId,
        );

        await client.query(
          `INSERT INTO movement_review (movement_id, shop_id, decision, reviewed_by, reviewed_at, note)
           VALUES ($1, $2, 'APPROVED', $3, to_timestamp($4 / 1000.0), $5)`,
          [movementId, shopId, userId, d.reviewed_at, d.review_note ?? null],
        );
        await appendChangeLog(client, shopId, 'movement_review', movementId, op.opId);

        if (d.purchase) {
          const approvedQtyMilli = d.approved_delta_milli ?? Number(reqRow.delta_milli);
          await client.query(
            `INSERT INTO purchase (id, shop_id, supplier_id, created_by, total_paise, bought_at, invoice_no)
             VALUES ($1, $2, $3, $4, $5, to_timestamp($6 / 1000.0), $7)
             ON CONFLICT (id) DO NOTHING`,
            [d.purchase.id, shopId, d.purchase.supplier_id, userId, d.purchase.total_paise, d.reviewed_at, d.purchase.invoice_no ?? null],
          );
          await appendChangeLog(client, shopId, 'purchase', d.purchase.id, op.opId);
          const purchaseItemId = crypto.randomUUID();
          await client.query(
            `INSERT INTO purchase_item (id, shop_id, purchase_id, product_id, qty_milli, unit_cost_paise)
             VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`,
            [purchaseItemId, shopId, d.purchase.id, reqRow.product_id, approvedQtyMilli, d.purchase.unit_cost_paise],
          );
          await appendChangeLog(client, shopId, 'purchase_item', purchaseItemId, op.opId);
          if (d.purchase.paid_now_paise > 0 && d.purchase.payment_id && d.purchase.payment_method) {
            await client.query(
              `INSERT INTO supplier_payment (id, shop_id, supplier_id, purchase_id, amount_paise, method, paid_at, created_by)
               VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0), $8)
               ON CONFLICT (id) DO NOTHING`,
              [d.purchase.payment_id, shopId, d.purchase.supplier_id, d.purchase.id, d.purchase.paid_now_paise, d.purchase.payment_method, d.reviewed_at, userId],
            );
            await appendChangeLog(client, shopId, 'supplier_payment', d.purchase.payment_id, op.opId);
          }
          const avgCostRes = await client.query<{ avg_cost_paise: string }>(
            `SELECT avg_cost_paise FROM product_cost WHERE shop_id = $1 AND product_id = $2`,
            [shopId, reqRow.product_id],
          );
          const stockRes = await client.query<{ stock_milli: string }>(
            `SELECT stock_milli FROM stock_level WHERE shop_id = $1 AND product_id = $2`,
            [shopId, reqRow.product_id],
          );
          const stockAfter = Number(stockRes.rows[0]?.stock_milli ?? approvedQtyMilli);
          const avgCost = calculateMovingAverageCost(
            Math.max(0, stockAfter - approvedQtyMilli),
            Number(avgCostRes.rows[0]?.avg_cost_paise ?? 0),
            approvedQtyMilli,
            d.purchase.unit_cost_paise,
          );
          await client.query(
            `INSERT INTO product_cost (shop_id, product_id, avg_cost_paise, last_cost_paise)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (shop_id, product_id) DO UPDATE
             SET avg_cost_paise = EXCLUDED.avg_cost_paise, last_cost_paise = EXCLUDED.last_cost_paise`,
            [shopId, reqRow.product_id, avgCost, d.purchase.unit_cost_paise],
          );
          await appendChangeLog(client, shopId, 'product_cost', reqRow.product_id, op.opId);
        }
      }

      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.EXPENSE_CREATE: {
      const e = op.payload;
      // Staff expenses are always paid from TILL (§3.4)
      const paidFrom = user.role === 'OWNER' ? e.paid_from : 'TILL';

      await client.query(
        `INSERT INTO expense (id, shop_id, created_by, category, amount_paise, paid_from, note, spent_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0))
         ON CONFLICT (id) DO NOTHING`,
        [e.id, shopId, userId, e.category, e.amount_paise, paidFrom, e.note ?? null, e.spent_at],
      );
      await appendChangeLog(client, shopId, 'expense', e.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.EXPENSE_REVIEW: {
      const r = op.payload;
      await client.query(
        `INSERT INTO expense_review (expense_id, shop_id, decision, reviewed_by, reviewed_at, note)
         VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0), $6)
         ON CONFLICT (expense_id) DO UPDATE
         SET decision = EXCLUDED.decision, reviewed_by = EXCLUDED.reviewed_by, reviewed_at = EXCLUDED.reviewed_at, note = EXCLUDED.note`,
        [r.expense_id, shopId, r.decision, userId, r.reviewed_at, r.note ?? null],
      );
      await appendChangeLog(client, shopId, 'expense_review', r.expense_id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.SUPPLIER_CREATE: {
      const s = op.payload;
      await client.query(
        `INSERT INTO supplier (id, shop_id, name, phone)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO NOTHING`,
        [s.id, shopId, s.name, s.phone ?? null],
      );
      await appendChangeLog(client, shopId, 'supplier', s.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.SUPPLIER_PATCH: {
      const s = op.payload;
      const patch = buildAllowlistPatch(SUPPLIER_ALLOWLIST, s.fields, 3);
      const res = await client.query(
        `UPDATE supplier SET ${patch.setClause} WHERE shop_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [shopId, s.id, ...patch.values],
      );
      if (res.rowCount === 0) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.CONSTRAINT };
      }
      await appendChangeLog(client, shopId, 'supplier', s.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.SUPPLIER_DELETE: {
      await client.query(
        `UPDATE supplier SET deleted_at = now() WHERE shop_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [shopId, op.payload.id],
      );
      await appendChangeLog(client, shopId, 'supplier', op.payload.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.PURCHASE_CREATE: {
      const p = op.payload;
      await client.query(
        `INSERT INTO purchase (id, shop_id, supplier_id, created_by, total_paise, bought_at, invoice_no)
         VALUES ($1, $2, $3, $4, $5, to_timestamp($6 / 1000.0), $7)
         ON CONFLICT (id) DO NOTHING`,
        [p.id, shopId, p.supplier_id, userId, p.total_paise, p.bought_at, p.invoice_no ?? null],
      );
      await appendChangeLog(client, shopId, 'purchase', p.id, op.opId);

      for (const item of p.items) {
        await client.query(
          `INSERT INTO purchase_item (id, shop_id, purchase_id, product_id, qty_milli, unit_cost_paise)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [item.id, shopId, p.id, item.product_id, item.qty_milli, item.unit_cost_paise],
        );
        await appendChangeLog(client, shopId, 'purchase_item', item.id, op.opId);

        if (!p.stock_already_added) {
          // Purchase is the stock source for callers that have not already recorded a stock movement.
          const movementId = crypto.randomUUID();
          await client.query(
            `INSERT INTO stock_movement (id, shop_id, product_id, created_by, delta_milli, reason, ref_id, at)
             VALUES ($1, $2, $3, $4, $5, 'PURCHASE', $6, to_timestamp($7 / 1000.0))`,
            [movementId, shopId, item.product_id, userId, item.qty_milli, p.id, p.bought_at],
          );
          await appendChangeLog(client, shopId, 'stock_movement', movementId, op.opId);
          await updateStockLevelProjection(client, shopId, item.product_id, item.qty_milli, op.opId);
        }

        if (!p.cost_already_added) {
          const currentCostRes = await client.query<{ avg_cost_paise: string }>(
            'SELECT avg_cost_paise FROM product_cost WHERE shop_id = $1 AND product_id = $2',
            [shopId, item.product_id],
          );
          const oldAvgCost = currentCostRes.rows[0] ? Number(currentCostRes.rows[0].avg_cost_paise) : 0;
          const stockRes = await client.query<{ stock_milli: string }>(
            'SELECT stock_milli FROM stock_level WHERE shop_id = $1 AND product_id = $2',
            [shopId, item.product_id],
          );
          const stockAfter = Number(stockRes.rows[0]?.stock_milli ?? item.qty_milli);
          const stockBefore = stockAfter - item.qty_milli;
          const newAvg = calculateMovingAverageCost(stockBefore, oldAvgCost, item.qty_milli, item.unit_cost_paise);
          await client.query(
            `INSERT INTO product_cost (shop_id, product_id, avg_cost_paise, last_cost_paise)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (shop_id, product_id)
             DO UPDATE SET avg_cost_paise = EXCLUDED.avg_cost_paise, last_cost_paise = EXCLUDED.last_cost_paise`,
            [shopId, item.product_id, newAvg, item.unit_cost_paise],
          );
          await appendChangeLog(client, shopId, 'product_cost', item.product_id, op.opId);
        }
      }

      if ((p.paid_now_paise ?? 0) > 0 && p.payment_id && p.payment_method) {
        await client.query(
          `INSERT INTO supplier_payment (id, shop_id, supplier_id, purchase_id, amount_paise, method, paid_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0), $8)
           ON CONFLICT (id) DO NOTHING`,
          [p.payment_id, shopId, p.supplier_id, p.id, p.paid_now_paise, p.payment_method, p.bought_at, userId],
        );
        await appendChangeLog(client, shopId, 'supplier_payment', p.payment_id, op.opId);
      }

      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.SUPPLIER_PAYMENT: {
      const sp = op.payload;
      await client.query(
        `INSERT INTO supplier_payment (id, shop_id, supplier_id, purchase_id, amount_paise, method, paid_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0), $8)
         ON CONFLICT (id) DO NOTHING`,
        [sp.id, shopId, sp.supplier_id, sp.purchase_id ?? null, sp.amount_paise, sp.method, sp.paid_at, userId],
      );
      await appendChangeLog(client, shopId, 'supplier_payment', sp.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.SALE_REVIEW: {
      const sr = op.payload;

      // Check current state for invalid transitions (§3.1)
      const existingReview = await client.query<{ decision: string }>(
        'SELECT decision FROM sale_review WHERE shop_id = $1 AND sale_id = $2',
        [shopId, sr.sale_id],
      );
      if (existingReview.rows[0]?.decision === 'VOIDED') {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.INVALID_TRANSITION };
      }

      await client.query(
        `INSERT INTO sale_review (id, shop_id, sale_id, decision, reviewed_by, reviewed_at, note)
         VALUES ($1, $2, $3, $4, $5, to_timestamp($6 / 1000.0), $7)
         ON CONFLICT (id) DO UPDATE
         SET decision = EXCLUDED.decision, reviewed_by = EXCLUDED.reviewed_by, reviewed_at = EXCLUDED.reviewed_at, note = EXCLUDED.note`,
        [sr.id, shopId, sr.sale_id, sr.decision, userId, sr.reviewed_at, sr.note ?? null],
      );
      await appendChangeLog(client, shopId, 'sale_review', sr.id, op.opId);

      // If VOIDED, write compensating reversals for stock and ledger (§3.1, §BE-28)
      if (sr.decision === 'VOIDED') {
        const saleRes = await client.query<{ total_paise: string; customer_id: string | null; payment: string }>(
          'SELECT total_paise, customer_id, payment FROM sale WHERE shop_id = $1 AND id = $2',
          [shopId, sr.sale_id],
        );
        const saleRow = saleRes.rows[0];

        // Reverse stock items
        const itemsRes = await client.query<{ product_id: string; qty_milli: string }>(
          'SELECT product_id, qty_milli FROM sale_item WHERE shop_id = $1 AND sale_id = $2',
          [shopId, sr.sale_id],
        );
        for (const item of itemsRes.rows) {
          const reversalMvId = crypto.randomUUID();
          const restoreMilli = Number(item.qty_milli);
          await client.query(
            `INSERT INTO stock_movement (id, shop_id, product_id, created_by, delta_milli, reason, ref_id, at)
             VALUES ($1, $2, $3, $4, $5, 'VOID', $6, to_timestamp($7 / 1000.0))`,
            [reversalMvId, shopId, item.product_id, userId, restoreMilli, sr.sale_id, sr.reviewed_at],
          );
          await appendChangeLog(client, shopId, 'stock_movement', reversalMvId, op.opId);
          await updateStockLevelProjection(client, shopId, item.product_id, restoreMilli, op.opId);
        }

        // Reverse customer balance if credit sale
        if (saleRow && saleRow.payment === 'CREDIT' && saleRow.customer_id) {
          const reversalLedgerId = crypto.randomUUID();
          const reversalPaise = -Number(saleRow.total_paise);
          await client.query(
            `INSERT INTO ledger_entry (id, shop_id, customer_id, created_by, delta_paise, reason, ref_id, at)
             VALUES ($1, $2, $3, $4, $5, 'ADJUSTMENT', $6, to_timestamp($7 / 1000.0))`,
            [reversalLedgerId, shopId, saleRow.customer_id, userId, reversalPaise, sr.sale_id, sr.reviewed_at],
          );
          await appendChangeLog(client, shopId, 'ledger_entry', reversalLedgerId, op.opId);
          await updateCustomerBalanceProjection(client, shopId, saleRow.customer_id, reversalPaise, op.opId);
        }
      }

      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.SALE_EDIT: {
      const se = op.payload;

      const expectedItems = se.items.map((item) => ({
        ...item,
        expectedTotal: calculateLineTotal(item.qty_milli, item.unit_price_paise),
      }));
      for (const item of expectedItems) {
        if (item.expectedTotal !== item.line_total_paise) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.TOTAL_MISMATCH };
        }
      }
      const expectedTotal = calculateSaleTotal(
        expectedItems.map((i) => ({ lineTotalPaise: i.expectedTotal })),
      );
      if (expectedTotal !== se.total_paise) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.TOTAL_MISMATCH };
      }

      const saleRes = await client.query<{
        id: string;
        customer_id: string | null;
        payment: string;
        total_paise: string;
        created_by: string;
      }>(
        'SELECT id, customer_id, payment, total_paise, created_by FROM sale WHERE shop_id = $1 AND id = $2 FOR UPDATE',
        [shopId, se.sale_id],
      );
      const existingSale = saleRes.rows[0];
      if (!existingSale) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.NOT_FOUND_IN_SHOP };
      }

      const isOwnerOrVerifier = can(user, 'verify_sales');
      if (existingSale.created_by !== userId && !isOwnerOrVerifier) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.FORBIDDEN };
      }

      const reviewRes = await client.query<{ decision: string }>(
        'SELECT decision FROM sale_review WHERE shop_id = $1 AND sale_id = $2',
        [shopId, se.sale_id],
      );
      const currentDecision = reviewRes.rows[0]?.decision;
      if (currentDecision === 'VOIDED' || currentDecision === 'VERIFIED') {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.INVALID_TRANSITION };
      }

      // 1. Compute per-product stock delta (oldQty - newQty)
      const oldItemsRes = await client.query<{
        product_id: string;
        qty_milli: string;
        unit_factor_milli: number;
        base_qty_milli: string | null;
      }>(
        `SELECT product_id, qty_milli, unit_factor_milli, base_qty_milli
         FROM sale_item WHERE shop_id = $1 AND sale_id = $2`,
        [shopId, se.sale_id],
      );
      const oldQtyByProd = new Map<string, number>();
      for (const row of oldItemsRes.rows) {
        const baseQtyMilli = row.base_qty_milli
          ? Number(row.base_qty_milli)
          : toBaseMilli(Number(row.qty_milli), row.unit_factor_milli ?? 1000);
        oldQtyByProd.set(
          row.product_id,
          (oldQtyByProd.get(row.product_id) ?? 0) + baseQtyMilli,
        );
      }
      const newQtyByProd = new Map<string, number>();
      for (const item of se.items) {
        const factorMilli = item.unit_factor_milli ?? 1000;
        let baseQtyMilli: number;
        try {
          baseQtyMilli = toBaseMilli(item.qty_milli, factorMilli);
        } catch {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
        if (item.base_qty_milli !== undefined && item.base_qty_milli !== baseQtyMilli) {
          return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
        }
        newQtyByProd.set(
          item.product_id,
          (newQtyByProd.get(item.product_id) ?? 0) + baseQtyMilli,
        );
      }

      const allProdIds = new Set([...oldQtyByProd.keys(), ...newQtyByProd.keys()]);
      for (const productId of allProdIds) {
        const diffMilli = (oldQtyByProd.get(productId) ?? 0) - (newQtyByProd.get(productId) ?? 0);
        if (diffMilli !== 0) {
          const mvId = crypto.randomUUID();
          await client.query(
            `INSERT INTO stock_movement (id, shop_id, product_id, created_by, delta_milli, reason, ref_id, at)
             VALUES ($1, $2, $3, $4, $5, 'ADJUSTMENT', $6, to_timestamp($7 / 1000.0))`,
            [mvId, shopId, productId, userId, diffMilli, se.sale_id, se.edited_at],
          );
          await appendChangeLog(client, shopId, 'stock_movement', mvId, op.opId);
          await updateStockLevelProjection(client, shopId, productId, diffMilli, op.opId);
        }
      }

      // 2. Adjust customer credit balance if payment/customer/total changed
      const oldTotal = Number(existingSale.total_paise);
      const oldCreditCust = existingSale.payment === 'CREDIT' ? existingSale.customer_id : null;
      const newCreditCust = se.payment === 'CREDIT' ? (se.customer_id ?? null) : null;

      if (oldCreditCust && oldCreditCust === newCreditCust) {
        const netDelta = se.total_paise - oldTotal;
        if (netDelta !== 0) {
          const ledgerId = crypto.randomUUID();
          await client.query(
            `INSERT INTO ledger_entry (id, shop_id, customer_id, created_by, delta_paise, reason, ref_id, at)
             VALUES ($1, $2, $3, $4, $5, 'ADJUSTMENT', $6, to_timestamp($7 / 1000.0))`,
            [ledgerId, shopId, newCreditCust, userId, netDelta, se.sale_id, se.edited_at],
          );
          await appendChangeLog(client, shopId, 'ledger_entry', ledgerId, op.opId);
          await updateCustomerBalanceProjection(client, shopId, newCreditCust, netDelta, op.opId);
        }
      } else {
        if (oldCreditCust && oldTotal !== 0) {
          const revLedgerId = crypto.randomUUID();
          await client.query(
            `INSERT INTO ledger_entry (id, shop_id, customer_id, created_by, delta_paise, reason, ref_id, at)
             VALUES ($1, $2, $3, $4, $5, 'ADJUSTMENT', $6, to_timestamp($7 / 1000.0))`,
            [revLedgerId, shopId, oldCreditCust, userId, -oldTotal, se.sale_id, se.edited_at],
          );
          await appendChangeLog(client, shopId, 'ledger_entry', revLedgerId, op.opId);
          await updateCustomerBalanceProjection(client, shopId, oldCreditCust, -oldTotal, op.opId);
        }
        if (newCreditCust && se.total_paise !== 0) {
          const addLedgerId = crypto.randomUUID();
          await client.query(
            `INSERT INTO ledger_entry (id, shop_id, customer_id, created_by, delta_paise, reason, ref_id, at)
             VALUES ($1, $2, $3, $4, $5, 'CREDIT_SALE', $6, to_timestamp($7 / 1000.0))`,
            [addLedgerId, shopId, newCreditCust, userId, se.total_paise, se.sale_id, se.edited_at],
          );
          await appendChangeLog(client, shopId, 'ledger_entry', addLedgerId, op.opId);
          await updateCustomerBalanceProjection(client, shopId, newCreditCust, se.total_paise, op.opId);
        }
      }

      // 3. Update sale in place (preserving bill_no, created_by, sold_at) & replace items
      await client.query(
        `UPDATE sale SET customer_id = $3, payment = $4, total_paise = $5 WHERE shop_id = $1 AND id = $2`,
        [shopId, se.sale_id, se.customer_id ?? null, se.payment, se.total_paise],
      );
      await appendChangeLog(client, shopId, 'sale', se.sale_id, op.opId);

      await client.query('DELETE FROM sale_item WHERE shop_id = $1 AND sale_id = $2', [shopId, se.sale_id]);
      for (const item of se.items) {
        const factorMilli = item.unit_factor_milli ?? 1000;
        const baseQtyMilli = item.base_qty_milli ?? toBaseMilli(item.qty_milli, factorMilli);
        await client.query(
          `INSERT INTO sale_item (
             id, shop_id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise,
             unit_id, unit_name, unit_factor_milli, base_qty_milli
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            item.id,
            shopId,
            se.sale_id,
            item.product_id,
            item.qty_milli,
            item.unit_price_paise,
            item.line_total_paise,
            item.unit_id ?? null,
            item.unit_name ?? '',
            factorMilli,
            baseQtyMilli,
          ],
        );
        await appendChangeLog(client, shopId, 'sale_item', item.id, op.opId);
      }

      // 4. Mark Edited & Verified when edited by owner/verifier
      if (se.mark_verified || existingSale.created_by !== userId) {
        const reviewId = se.review_id ?? crypto.randomUUID();
        await client.query(
          `INSERT INTO sale_review (id, shop_id, sale_id, decision, reviewed_by, reviewed_at, note)
           VALUES ($1, $2, $3, 'VERIFIED', $4, to_timestamp($5 / 1000.0), 'Edited & Verified')
           ON CONFLICT (id) DO UPDATE
           SET decision = EXCLUDED.decision, reviewed_by = EXCLUDED.reviewed_by, reviewed_at = EXCLUDED.reviewed_at, note = EXCLUDED.note`,
          [reviewId, shopId, se.sale_id, userId, se.edited_at],
        );
        await appendChangeLog(client, shopId, 'sale_review', reviewId, op.opId);
      }

      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.STOCK_REVIEW: {
      const sr = op.payload;
      await client.query(
        `INSERT INTO movement_review (movement_id, shop_id, decision, reviewed_by, reviewed_at, note)
         VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0), $6)
         ON CONFLICT (movement_id) DO UPDATE
         SET decision = EXCLUDED.decision, reviewed_by = EXCLUDED.reviewed_by, reviewed_at = EXCLUDED.reviewed_at, note = EXCLUDED.note`,
        [sr.movement_id, shopId, sr.decision, userId, sr.reviewed_at, sr.note ?? null],
      );
      await appendChangeLog(client, shopId, 'movement_review', sr.movement_id, op.opId);

      // If rejected, remove movement delta from projection (§3.2)
      if (sr.decision === 'REJECTED') {
        const mvRes = await client.query<{ product_id: string; delta_milli: string }>(
          'SELECT product_id, delta_milli FROM stock_movement WHERE shop_id = $1 AND id = $2',
          [shopId, sr.movement_id],
        );
        if (mvRes.rows[0]) {
          const deltaToRemove = -Number(mvRes.rows[0].delta_milli);
          await updateStockLevelProjection(client, shopId, mvRes.rows[0].product_id, deltaToRemove, op.opId);
        }
      }

      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.CASH_CLOSE: {
      const cc = op.payload;

      // Check if already closed for this user and business_date (§3.5)
      const existing = await client.query(
        'SELECT id FROM cash_close WHERE shop_id = $1 AND user_id = $2 AND business_date = $3',
        [shopId, userId, cc.business_date],
      );
      if (existing.rows.length > 0) {
        return { opId: op.opId, status: SYNC_STATUS.DUPLICATE };
      }

      // Compute expected cash = CASH sales - TILL expenses (§3.5, §BE-32)
      const cashSalesRes = await client.query<{ total: string }>(
        `SELECT COALESCE(SUM(total_paise), 0) AS total
         FROM sale
         WHERE shop_id = $1 AND created_by = $2 AND payment = 'CASH'
           AND (sold_at AT TIME ZONE 'Asia/Kolkata')::date = $3::date`,
        [shopId, userId, cc.business_date],
      );
      const cashSales = Number(cashSalesRes.rows[0]?.total ?? 0);

      const tillExpensesRes = await client.query<{ total: string }>(
        `SELECT COALESCE(SUM(amount_paise), 0) AS total
         FROM expense
         WHERE shop_id = $1 AND created_by = $2 AND paid_from = 'TILL'
           AND (spent_at AT TIME ZONE 'Asia/Kolkata')::date = $3::date`,
        [shopId, userId, cc.business_date],
      );
      const tillExpenses = Number(tillExpensesRes.rows[0]?.total ?? 0);

      const expectedPaise = cashSales - tillExpenses;
      const diffPaise = cc.counted_paise - expectedPaise;

      await client.query(
        `INSERT INTO cash_close (id, shop_id, user_id, business_date, counted_paise, expected_paise, diff_paise, note, closed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, to_timestamp($9 / 1000.0))`,
        [cc.id, shopId, userId, cc.business_date, cc.counted_paise, expectedPaise, diffPaise, cc.note ?? null, cc.closed_at],
      );
      await appendChangeLog(client, shopId, 'cash_close', cc.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.EXPORT_LOG: {
      const ex = op.payload;
      await client.query(
        `INSERT INTO audit_log (shop_id, actor_id, action, entity, entity_id, meta)
         VALUES ($1, $2, 'EXPORT', 'export', $3, $4::jsonb)`,
        [
          shopId,
          userId,
          ex.id,
          JSON.stringify({
            dataset: ex.dataset,
            from_ms: ex.from_ms ?? null,
            to_ms: ex.to_ms ?? null,
            row_count: ex.row_count,
            exported_at: ex.exported_at,
          }),
        ],
      );
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }

    case OP_TYPES.ATTENDANCE_EVENT: {
      const a = op.payload;
      const isOwner = user.role === 'OWNER';
      if (!isOwner && (a.kind === 'MARK' || a.user_id !== userId)) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.FORBIDDEN };
      }

      const targetUserId = isOwner ? a.user_id : userId;
      const markedBy = userId;
      const workDate = istDateStringFromDay(istDay(a.at));
      const skewSeconds = Math.round((Date.now() - a.at) / 1000);

      // Rate limit: max 20 attendance events per person per IST day
      const countRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM attendance_event
         WHERE shop_id = $1 AND user_id = $2 AND work_date = $3::date`,
        [shopId, targetUserId, workDate],
      );
      if ((countRes.rows[0]?.cnt ?? 0) >= 20) {
        return { opId: op.opId, status: SYNC_STATUS.REJECTED, reason: REJECT_REASON.VALIDATION };
      }

      await client.query(
        `INSERT INTO attendance_event (
           id, shop_id, user_id, work_date, kind, status, at, skew_seconds, marked_by, note
         )
         VALUES ($1, $2, $3, $4::date, $5, $6, to_timestamp($7 / 1000.0), $8, $9, $10)
         ON CONFLICT (id) DO NOTHING`,
        [
          a.id,
          shopId,
          targetUserId,
          workDate,
          a.kind,
          a.status ?? null,
          a.at,
          skewSeconds,
          markedBy,
          a.note ?? null,
        ],
      );
      await appendChangeLog(client, shopId, 'attendance_event', a.id, op.opId);
      return { opId: op.opId, status: SYNC_STATUS.APPLIED };
    }
  }
}

async function hydrateEntityRow(
  client: PoolClient,
  shopId: string,
  entity: PullEntity,
  entityId: string,
): Promise<Record<string, unknown> | null> {
  switch (entity) {
    case 'product': {
      const res = await client.query('SELECT * FROM product WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'product_unit': {
      const res = await client.query('SELECT * FROM product_unit WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'customer': {
      const res = await client.query('SELECT * FROM customer WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'sale': {
      const res = await client.query('SELECT * FROM sale WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'sale_item': {
      const res = await client.query(
        `SELECT si.*, s.created_by AS sale_creator_id
         FROM sale_item si
         JOIN sale s ON s.shop_id = si.shop_id AND s.id = si.sale_id
         WHERE si.shop_id = $1 AND si.id = $2`,
        [shopId, entityId],
      );
      return res.rows[0] ?? null;
    }
    case 'stock_movement': {
      const res = await client.query('SELECT * FROM stock_movement WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'ledger_entry': {
      const res = await client.query('SELECT * FROM ledger_entry WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'movement_review': {
      const res = await client.query(
        `SELECT mr.*, sm.created_by AS movement_creator_id
         FROM movement_review mr
         JOIN stock_movement sm ON sm.shop_id = mr.shop_id AND sm.id = mr.movement_id
         WHERE mr.shop_id = $1 AND mr.movement_id = $2`,
        [shopId, entityId],
      );
      return res.rows[0] ?? null;
    }
    case 'stock_request': {
      const res = await client.query('SELECT * FROM stock_request WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'expense': {
      const res = await client.query('SELECT * FROM expense WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'expense_review': {
      const res = await client.query(
        `SELECT er.*, e.created_by AS expense_creator_id
         FROM expense_review er
         JOIN expense e ON e.shop_id = er.shop_id AND e.id = er.expense_id
         WHERE er.shop_id = $1 AND er.expense_id = $2`,
        [shopId, entityId],
      );
      return res.rows[0] ?? null;
    }
    case 'sale_review': {
      const res = await client.query(
        `SELECT sr.*, s.created_by AS sale_creator_id
         FROM sale_review sr
         JOIN sale s ON s.shop_id = sr.shop_id AND s.id = sr.sale_id
         WHERE sr.shop_id = $1 AND sr.id = $2`,
        [shopId, entityId],
      );
      return res.rows[0] ?? null;
    }
    case 'cash_close': {
      const res = await client.query('SELECT * FROM cash_close WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'supplier': {
      const res = await client.query('SELECT * FROM supplier WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'purchase': {
      const res = await client.query('SELECT * FROM purchase WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'purchase_item': {
      const res = await client.query('SELECT * FROM purchase_item WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'supplier_payment': {
      const res = await client.query('SELECT * FROM supplier_payment WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'product_cost': {
      const res = await client.query('SELECT * FROM product_cost WHERE shop_id = $1 AND product_id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'shop_profile': {
      const res = await client.query(
        'SELECT id, name, address, phone, gstin, bill_footer, bill_show_staff, bill_width, office_start_time, office_end_time FROM shop WHERE id = $1',
        [shopId],
      );
      return res.rows[0] ?? null;
    }
    case 'user_directory': {
      const res = await client.query(
        'SELECT id, name, display_name, role, active FROM app_user WHERE shop_id = $1 AND id = $2',
        [shopId, entityId],
      );
      return res.rows[0] ?? null;
    }
    case 'sale_item_cost': {
      const res = await client.query('SELECT * FROM sale_item_cost WHERE shop_id = $1 AND sale_item_id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'sale_flag': {
      const res = await client.query('SELECT * FROM sale_flag WHERE shop_id = $1 AND sale_id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'stock_level': {
      const res = await client.query('SELECT * FROM stock_level WHERE shop_id = $1 AND product_id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'customer_balance': {
      const res = await client.query('SELECT * FROM customer_balance WHERE shop_id = $1 AND customer_id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'audit_log': {
      const res = await client.query('SELECT * FROM audit_log WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    case 'attendance_event': {
      const res = await client.query('SELECT * FROM attendance_event WHERE shop_id = $1 AND id = $2', [shopId, entityId]);
      return res.rows[0] ?? null;
    }
    default:
      return null;
  }
}

export const syncRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  app.addHook('onRequest', async (request) => {
    const raw = request.headers[PROTOCOL_HEADER];
    const headerVal = Array.isArray(raw) ? raw[0] : raw;
    const parsedVersion = headerVal !== undefined ? Number.parseInt(String(headerVal), 10) : NaN;
    if (!Number.isFinite(parsedVersion) || parsedVersion < PROTOCOL_VERSION) {
      throw new UpgradeRequiredError(
        'Your app version is outdated and cannot sync. Please update the app; your offline data is safe.',
      );
    }
  });

  /**
   * POST /sync/push (§BE-08, §BE-26)
   * Idempotent batch push with per-op SAVEPOINT isolation and DB permission enforcement.
   */
  app.post(
    '/sync/push',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const parseResult = PushRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        throw new ValidationError(parseResult.error.issues.map((i) => i.message).join(', '));
      }

      const tokenUser = request.user!;

      // 1. Load active state, role, and permissions directly from DB (§5, §BE-26)
      const userRes = await withTransaction(async (client) => {
        return client.query<{
          id: string;
          shop_id: string;
          role: 'OWNER' | 'SALESMAN' | 'STOREMAN';
          permissions: UserAuthContext['permissions'];
          active: boolean;
        }>(
          'SELECT id, shop_id, role, permissions, active FROM app_user WHERE id = $1 AND shop_id = $2',
          [tokenUser.id, tokenUser.shopId],
        );
      });

      const dbUser = userRes.rows[0];
      if (!dbUser || dbUser.active === false) {
        return reply.code(403).send({ error: 'ACCOUNT_DISABLED', message: 'Account is disabled' });
      }

      const userCtx: UserAuthContext = {
        id: dbUser.id,
        shopId: dbUser.shop_id,
        role: dbUser.role,
        permissions: dbUser.permissions ?? {},
        active: dbUser.active,
      };

      const { ops } = parseResult.data;

      const results = await withTransaction(async (client) => {
        const opResults: OpResult[] = [];

        for (const op of ops) {
          // Check capability via universal can() (§5, §BE-26)
          if (!can(userCtx, op.type)) {
            opResults.push({
              opId: op.opId,
              status: SYNC_STATUS.REJECTED,
              reason: REJECT_REASON.FORBIDDEN,
            });
            continue;
          }

          const payloadHash = hashPayload(op.payload);
          const existing = await client.query<{ payload_hash: string; status: string }>(
            'SELECT payload_hash, status FROM processed_op WHERE shop_id = $1 AND op_id = $2',
            [userCtx.shopId, op.opId],
          );

          if (existing.rows.length > 0) {
            const prev = existing.rows[0]!;
            if (prev.payload_hash === payloadHash) {
              opResults.push({ opId: op.opId, status: SYNC_STATUS.DUPLICATE });
            } else {
              opResults.push({
                opId: op.opId,
                status: SYNC_STATUS.REJECTED,
                reason: REJECT_REASON.OP_ID_REUSE,
              });
            }
            continue;
          }

          await client.query('SAVEPOINT op_sp');
          let result: OpResult;
          try {
            result = await applyOp(client, userCtx, op, parseResult.data.deviceId);
            if (result.status === SYNC_STATUS.REJECTED) {
              await client.query('ROLLBACK TO SAVEPOINT op_sp');
            }
            await client.query('RELEASE SAVEPOINT op_sp');
          } catch (err: any) {
            app.log.error({ err, opId: op.opId }, 'applyOp failed with exception');
            await client.query('ROLLBACK TO SAVEPOINT op_sp');
            await client.query('RELEASE SAVEPOINT op_sp');
            result = {
              opId: op.opId,
              status: SYNC_STATUS.REJECTED,
              reason: REJECT_REASON.CONSTRAINT,
            };
          }

          await client.query(
            `INSERT INTO processed_op (shop_id, op_id, payload_hash, status, result)
             VALUES ($1, $2, $3, $4, $5::jsonb)
             ON CONFLICT (shop_id, op_id) DO NOTHING`,
            [userCtx.shopId, op.opId, payloadHash, result.status, JSON.stringify(result)],
          );

          opResults.push(result);
        }

        return opResults;
      });

      return reply.code(200).send({ results });
    },
  );

  /**
   * GET /sync/pull (§BE-11, §BE-31)
   * Scanned cursor delta pull with strict role-filtered visibility.
   */
  app.get(
    '/sync/pull',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const parseResult = PullQuerySchema.safeParse(request.query);
      if (!parseResult.success) {
        throw new ValidationError(parseResult.error.issues.map((i) => i.message).join(', '));
      }

      const tokenUser = request.user!;

      // Load active user context
      const userRes = await withTransaction(async (client) => {
        return client.query<{
          id: string;
          shop_id: string;
          role: 'OWNER' | 'SALESMAN' | 'STOREMAN';
          permissions: UserAuthContext['permissions'];
          active: boolean;
          version: number;
        }>(
          'SELECT id, shop_id, role, permissions, active, version FROM app_user WHERE id = $1 AND shop_id = $2',
          [tokenUser.id, tokenUser.shopId],
        );
      });

      const dbUser = userRes.rows[0];
      if (!dbUser || dbUser.active === false) {
        return reply.code(403).send({ error: 'ACCOUNT_DISABLED', message: 'Account is disabled' });
      }

      const userCtx: UserAuthContext = {
        id: dbUser.id,
        shopId: dbUser.shop_id,
        role: dbUser.role,
        permissions: dbUser.permissions ?? {},
        active: dbUser.active,
      };

      const { cursor, limit } = parseResult.data;

      const payload = await withTransaction(async (client) => {
        const logRes = await client.query<{
          seq: string;
          entity: PullEntity;
          entity_id: string;
        }>(
          `SELECT seq, entity, entity_id
           FROM change_log
           WHERE shop_id = $1 AND seq > $2
           ORDER BY seq ASC
           LIMIT $3`,
          [userCtx.shopId, cursor, limit + 1],
        );

        const hasMore = logRes.rows.length > limit;
        const pageRows = hasMore ? logRes.rows.slice(0, limit) : logRes.rows;

        const changes: PullChange[] = [];
        let nextCursor = cursor;

        // SCANNED CURSOR SEMANTICS (§6.1):
        // nextCursor advances to highest seq SCANNED, even if 0 rows are visible to this role!
        for (const entry of pageRows) {
          nextCursor = Number(entry.seq);
          const rawRow = await hydrateEntityRow(client, userCtx.shopId, entry.entity, entry.entity_id);
          if (rawRow) {
            const filteredRow = serializeEntityRow(entry.entity, rawRow, userCtx);
            if (filteredRow !== null) {
              changes.push({ entity: entry.entity, row: filteredRow });
            }
          }
        }

        return {
          changes,
          nextCursor,
          hasMore,
          me: {
            role: dbUser.role,
            permissions: dbUser.permissions ?? {},
            active: dbUser.active,
            version: Number(dbUser.version ?? 1),
          },
        };
      });

      return reply.code(200).send(payload);
    },
  );
};
