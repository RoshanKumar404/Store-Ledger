import React from 'react';
import { StyleSheet, Text, View, TouchableOpacity } from 'react-native';
import { theme } from '../../theme/tokens';
import { useCan } from '../../hooks/useCan';
import type { ProductWithStock } from '../../db/repositories/interfaces/product.interface';

interface ProductCardProps {
  product: ProductWithStock;
  onEdit?: (product: ProductWithStock) => void;
  onManageStock?: (product: ProductWithStock) => void;
}

/**
 * Format quantity in milli-units to user-facing unit string
 */
function formatStockQuantity(qtyMilli: number, unit: string): string {
  if (['pc', 'pkt', 'box', 'bottle'].includes(unit)) {
    const pcs = Math.round(qtyMilli / 1000);
    return `${pcs} ${unit}`;
  }
  const qty = (qtyMilli / 1000).toFixed(qtyMilli % 1000 === 0 ? 0 : 2);
  return `${qty} ${unit}`;
}

/**
 * ProductCard Component
 *
 * Performance Optimized: Wrapped in React.memo with shallow prop comparison
 * to eliminate layout recalculation and re-renders during catalog list scrolling.
 * Zero emojis in design.
 */
export const ProductCard = React.memo(function ProductCard({
  product,
  onEdit,
  onManageStock,
}: ProductCardProps) {
  const canViewPrice = useCan('price_view');
  const isNegativeStock = product.stock_milli < 0;
  const isLowStock = !isNegativeStock && product.stock_milli <= product.low_stock_milli;
  const priceRupees = (product.price_paise / 100).toFixed(2);
  const stockDisplay = formatStockQuantity(product.stock_milli, product.unit);

  return (
    <View style={styles.card}>
      <View style={styles.mainInfo}>
        <View style={styles.titleRow}>
          <Text style={styles.productName} numberOfLines={1}>
            {product.name}
          </Text>
          <View style={styles.unitBadge}>
            <Text style={styles.unitBadgeText}>{product.unit.toUpperCase()}</Text>
          </View>
        </View>

        {product.barcode ? (
          <Text style={styles.barcodeText} numberOfLines={1}>
            Barcode: {product.barcode}
          </Text>
        ) : null}

        <View style={styles.detailsRow}>
          {canViewPrice ? <Text style={styles.priceText}>₹{priceRupees}</Text> : null}

          <View
            style={[
              styles.stockPill,
              isNegativeStock
                ? styles.stockPillNegative
                : isLowStock
                  ? styles.stockPillLow
                  : styles.stockPillNormal,
            ]}
          >
            <View
              style={[
                styles.stockDot,
                isNegativeStock
                  ? styles.stockDotNegative
                  : isLowStock
                    ? styles.stockDotLow
                    : styles.stockDotNormal,
              ]}
            />
            <Text
              style={[
                styles.stockText,
                isNegativeStock
                  ? styles.stockTextNegative
                  : isLowStock
                    ? styles.stockTextLow
                    : styles.stockTextNormal,
              ]}
            >
              {stockDisplay}
              {isNegativeStock ? ' · Negative' : isLowStock ? ' · Low' : ''}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.buttonGroup}>
        <TouchableOpacity
          style={styles.addStockQuickBtn}
          onPress={() => (onManageStock ? onManageStock(product) : onEdit?.(product))}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
        >
          <Text style={styles.addStockQuickText}>+ Stock</Text>
        </TouchableOpacity>

        {onEdit ? (
          <TouchableOpacity
            style={styles.editButton}
            onPress={() => onEdit(product)}
            activeOpacity={0.7}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          >
            <Text style={styles.editButtonText}>Edit</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.card,
    borderCurve: 'continuous',
    padding: theme.spacing.md,
    marginBottom: theme.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...theme.shadows.card,
  },
  mainInfo: {
    flex: 1,
    marginRight: theme.spacing.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  productName: {
    fontFamily: theme.typography.fontFamily.semiBold,
    fontSize: theme.typography.fontSize.body,
    fontWeight: theme.typography.fontWeight.semiBold,
    color: theme.colors.text.primary,
    flexShrink: 1,
    marginRight: 8,
  },
  unitBadge: {
    backgroundColor: '#F1F5F9',
    borderRadius: theme.radii.pill,
    borderCurve: 'continuous',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  unitBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: theme.colors.text.secondary,
    letterSpacing: 0.5,
  },
  barcodeText: {
    fontSize: 11,
    color: theme.colors.text.muted,
    marginBottom: 6,
    fontFamily: 'monospace',
  },
  detailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  priceText: {
    fontFamily: theme.typography.fontFamily.medium,
    fontSize: theme.typography.fontSize.subtitle,
    fontWeight: theme.typography.fontWeight.medium,
    fontVariant: ['tabular-nums'],
    color: theme.colors.brand.primaryDark,
    marginRight: theme.spacing.md,
  },
  stockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: theme.radii.pill,
    borderCurve: 'continuous',
  },
  stockPillNormal: {
    backgroundColor: '#EFE9DF',
  },
  stockPillLow: {
    backgroundColor: '#FEF2F2',
  },
  stockPillNegative: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  stockDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
  },
  stockDotNormal: {
    backgroundColor: theme.colors.status.inStock,
  },
  stockDotLow: {
    backgroundColor: theme.colors.status.lowStock,
  },
  stockDotNegative: {
    backgroundColor: '#DC2626',
  },
  stockText: {
    fontSize: 12,
    fontWeight: '600',
  },
  stockTextNormal: {
    color: '#9A3412',
  },
  stockTextLow: {
    color: '#991B1B',
  },
  stockTextNegative: {
    color: '#DC2626',
    fontWeight: '700',
  },
  buttonGroup: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
  },
  addStockQuickBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: theme.radii.sm,
    borderCurve: 'continuous',
    backgroundColor: theme.colors.brand.primaryLight,
    ...theme.hairlines.button,
  },
  addStockQuickText: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.brand.primaryDark,
  },
  editButton: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: theme.radii.sm,
    borderCurve: 'continuous',
    backgroundColor: theme.colors.surface.input,
    ...theme.hairlines.button,
  },
  editButtonText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
});
