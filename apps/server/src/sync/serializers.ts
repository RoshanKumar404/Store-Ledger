import type { PullEntity } from '@kirana/shared';

export interface UserAuthContext {
  id: string;
  shopId: string;
  role: 'OWNER' | 'SALESMAN' | 'STOREMAN';
  permissions: {
    sell?: boolean;
    sell_credit?: boolean;
    credit_limit_paise?: number;
    discount_max_pct?: number;
    stock_view?: boolean;
    stock_propose?: boolean;
    stock_direct?: boolean;
    price_view?: boolean;
    customer_add?: boolean;
    expense_add?: boolean;
  };
  active?: boolean;
}

/**
 * Role-Filtered Entity Serializer (§6.2)
 *
 * Implements strict allowlist projection for each entity and role.
 * Sensitive financial columns (product costs, profit, customer balances,
 * expected cash, audit logs, and owner reviews) are NEVER leaked to staff.
 *
 * Returns null if the row is not visible to this user.
 */
export function serializeEntityRow(
  entity: PullEntity,
  row: Record<string, unknown>,
  user: UserAuthContext,
): Record<string, unknown> | null {
  if (user.active === false) {
    return null;
  }

  // 1. OWNER has full visibility into all business entities
  if (user.role === 'OWNER') {
    // Projections are not sent to OWNER (OWNER calculates from raw movements)
    if (entity === 'stock_level' || entity === 'customer_balance') {
      return null;
    }
    // audit_log is online-only REST
    if (entity === 'audit_log') {
      return null;
    }
    return row;
  }

  // 2. STAFF (SALESMAN / STOREMAN) filtering
  switch (entity) {
    case 'product': {
      const showPrice =
        user.role === 'SALESMAN'
          ? user.permissions.price_view !== false
          : user.permissions.price_view === true;

      const serialized: Record<string, unknown> = {
        id: row.id,
        name: row.name,
        unit: row.unit,
        low_stock_milli: row.low_stock_milli,
        barcode: row.barcode,
        deleted_at: row.deleted_at,
      };

      if (showPrice && row.price_paise !== undefined) {
        serialized.price_paise = row.price_paise;
      }

      return serialized;
    }

    case 'product_unit': {
      const showPrice =
        user.role === 'SALESMAN'
          ? user.permissions.price_view !== false
          : user.permissions.price_view === true;

      const serialized: Record<string, unknown> = {
        id: row.id,
        product_id: row.product_id,
        name: row.name,
        factor_milli: row.factor_milli,
        barcode: row.barcode,
        archived_at: row.archived_at,
      };
      if (showPrice) {
        serialized.price_paise = row.price_paise;
      }
      return serialized;
    }

    case 'stock_level': {
      if (user.role === 'SALESMAN' && user.permissions.stock_view === false) {
        return null;
      }
      return {
        product_id: row.product_id,
        stock_milli: row.stock_milli,
      };
    }

    case 'stock_movement': {
      // Staff only sees their own stock movements
      if (row.created_by !== user.id) {
        return null;
      }
      return {
        id: row.id,
        product_id: row.product_id,
        delta_milli: row.delta_milli,
        reason: row.reason,
        ref_id: row.ref_id,
        at: row.at,
      };
    }

    case 'movement_review': {
      // Reviews only visible if the movement was created by this user
      // Note: hydrated row contains movement_creator_id
      if (row.movement_creator_id !== user.id) {
        return null;
      }
      return {
        movement_id: row.movement_id,
        decision: row.decision,
        reviewed_at: row.reviewed_at,
        note: row.note,
      };
    }

    case 'customer': {
      if (user.role !== 'SALESMAN') {
        return null;
      }
      return {
        id: row.id,
        customer_no: row.customer_no ?? null,
        name: row.name,
        phone: row.phone,
        deleted_at: row.deleted_at,
      };
    }

    case 'customer_balance': {
      if (user.role !== 'SALESMAN' || !user.permissions.sell_credit) {
        return null;
      }
      return {
        customer_id: row.customer_id,
        owed_paise: row.owed_paise,
      };
    }

    case 'sale': {
      if (user.role !== 'SALESMAN' || row.created_by !== user.id) {
        return null;
      }
      return {
        id: row.id,
        bill_no: row.bill_no ?? null,
        customer_id: row.customer_id,
        created_by: row.created_by,
        total_paise: row.total_paise,
        payment: row.payment,
        sold_at: row.sold_at,
      };
    }

    case 'sale_item': {
      if (user.role !== 'SALESMAN' || row.sale_creator_id !== user.id) {
        return null;
      }
      return {
        id: row.id,
        sale_id: row.sale_id,
        product_id: row.product_id,
        qty_milli: row.qty_milli,
        unit_price_paise: row.unit_price_paise,
        line_total_paise: row.line_total_paise,
      };
    }

    case 'sale_review': {
      if (user.role !== 'SALESMAN' || row.sale_creator_id !== user.id) {
        return null;
      }
      return {
        id: row.id,
        sale_id: row.sale_id,
        decision: row.decision,
        reviewed_at: row.reviewed_at,
        note: row.note,
      };
    }

    case 'expense': {
      if (user.role !== 'SALESMAN' || row.created_by !== user.id) {
        return null;
      }
      return {
        id: row.id,
        category: row.category,
        amount_paise: row.amount_paise,
        paid_from: row.paid_from,
        note: row.note,
        spent_at: row.spent_at,
      };
    }

    case 'expense_review': {
      if (user.role !== 'SALESMAN' || row.expense_creator_id !== user.id) {
        return null;
      }
      return {
        expense_id: row.expense_id,
        decision: row.decision,
        reviewed_at: row.reviewed_at,
        note: row.note,
      };
    }

    case 'cash_close': {
      if (user.role !== 'SALESMAN' || row.user_id !== user.id) {
        return null;
      }
      // Staff serializer STRICTLY excludes expected_paise and diff_paise (§6.2, §BE-32)
      return {
        id: row.id,
        business_date: row.business_date,
        counted_paise: row.counted_paise,
        note: row.note,
        closed_at: row.closed_at,
      };
    }

    case 'stock_request': {
      if (row.requested_by !== user.id) {
        return null;
      }
      return {
        id: row.id,
        product_id: row.product_id,
        delta_milli: row.delta_milli,
        reason: row.reason,
        note: row.note,
        status: row.status,
        review_note: row.review_note,
        requested_at: row.requested_at,
        reviewed_at: row.reviewed_at,
      };
    }

    case 'shop_profile': {
      return {
        id: row.id,
        name: row.name,
        address: row.address ?? null,
        phone: row.phone ?? null,
        gstin: row.gstin ?? null,
        bill_footer: row.bill_footer ?? null,
        bill_show_staff: Boolean(row.bill_show_staff),
        bill_width: row.bill_width ?? 'MM80',
      };
    }

    case 'user_directory': {
      if (row.id !== user.id) {
        return null;
      }
      return {
        id: row.id,
        name: row.name,
        display_name: row.display_name ?? row.name,
        role: row.role,
        active: row.active,
      };
    }

    case 'attendance_event': {
      if (row.user_id !== user.id) {
        return null;
      }
      return {
        id: row.id,
        user_id: row.user_id,
        work_date: row.work_date,
        kind: row.kind,
        status: row.status ?? null,
        at: row.at,
        skew_seconds: row.skew_seconds ?? null,
        marked_by: row.marked_by,
        note: row.note ?? null,
      };
    }

    // Secret financial / back-office tables: NEVER visible to staff
    case 'sale_flag':
    case 'sale_item_cost':
    case 'product_cost':
    case 'supplier':
    case 'purchase':
    case 'purchase_item':
    case 'supplier_payment':
    case 'ledger_entry':
    case 'audit_log':
    default:
      return null;
  }
}
