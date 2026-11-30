import React from 'react';
import { StyleSheet, Text, View, TouchableOpacity } from 'react-native';
import { theme } from '../../theme/tokens';
import type { CartItem } from '../../hooks/useCart';

interface CartItemRowProps {
  item: CartItem;
  onIncrement: (productId: string) => void;
  onDecrement: (productId: string) => void;
  onRemove: (productId: string) => void;
  onEditWeight?: (item: CartItem) => void;
}

function formatCartQuantity(qtyMilli: number, unit: 'pc' | 'kg' | 'l'): string {
  if (unit === 'pc') {
    return `${Math.round(qtyMilli / 1000)}`;
  }
  const qty = qtyMilli / 1000;
  return qty % 1 === 0 ? `${qty.toFixed(0)} ${unit}` : `${qty.toFixed(3)} ${unit}`;
}

export const CartItemRow = React.memo(function CartItemRow({
  item,
  onIncrement,
  onDecrement,
  onRemove,
  onEditWeight,
}: CartItemRowProps) {
  const lineTotalRupees = (item.lineTotalPaise / 100).toFixed(2);
  const unitPriceRupees = (item.unitPricePaise / 100).toFixed(2);
  const qtyDisplay = formatCartQuantity(item.qtyMilli, item.unit);
  const isFractionalUnit = item.unit === 'kg' || item.unit === 'l';

  return (
    <View style={styles.container}>
      {/* Product Details */}
      <View style={styles.detailsCol}>
        <View style={styles.titleRow}>
          <Text style={styles.productName} numberOfLines={1}>
            {item.name}
          </Text>
          <View style={styles.unitBadge}>
            <Text style={styles.unitBadgeText}>{item.unit.toUpperCase()}</Text>
          </View>
        </View>

        <Text style={styles.rateText}>
          ₹{unitPriceRupees} / {item.unit}
        </Text>
      </View>

      {/* Stepper Controls */}
      <View style={styles.stepperContainer}>
        <TouchableOpacity
          style={styles.stepBtn}
          onPress={() => onDecrement(item.productId)}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
        >
          <Text style={styles.stepBtnText}>-</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.qtyBox, isFractionalUnit && styles.qtyBoxInteractive]}
          onPress={() => isFractionalUnit && onEditWeight && onEditWeight(item)}
          disabled={!isFractionalUnit}
          activeOpacity={0.7}
        >
          <Text style={styles.qtyText}>{qtyDisplay}</Text>
          {isFractionalUnit ? <Text style={styles.tapToEditHint}>tap</Text> : null}
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.stepBtn}
          onPress={() => onIncrement(item.productId)}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
        >
          <Text style={styles.stepBtnText}>+</Text>
        </TouchableOpacity>
      </View>

      {/* Line Total & Remove */}
      <View style={styles.priceCol}>
        <Text style={styles.lineTotalText}>₹{lineTotalRupees}</Text>
        <TouchableOpacity
          onPress={() => onRemove(item.productId)}
          style={styles.removeBtn}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={styles.removeBtnText}>Remove</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...theme.shadows.card,
  },
  detailsCol: {
    flex: 1.2,
    marginRight: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  productName: {
    fontFamily: theme.typography.fontFamily.semiBold,
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text.primary,
    flexShrink: 1,
    marginRight: 6,
  },
  unitBadge: {
    backgroundColor: '#F1F5F9',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  unitBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: theme.colors.text.secondary,
  },
  rateText: {
    fontSize: 12,
    color: theme.colors.text.secondary,
  },
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 2,
    marginRight: 10,
  },
  stepBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  stepBtnText: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
    lineHeight: 18,
  },
  qtyBox: {
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 44,
  },
  qtyBoxInteractive: {
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.brand.primary,
    borderStyle: 'dashed',
  },
  qtyText: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  tapToEditHint: {
    fontSize: 8,
    color: theme.colors.brand.primary,
    fontWeight: '600',
  },
  priceCol: {
    alignItems: 'flex-end',
    minWidth: 70,
  },
  lineTotalText: {
    fontFamily: theme.typography.fontFamily.bold,
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  removeBtn: {
    marginTop: 4,
  },
  removeBtnText: {
    fontSize: 11,
    color: '#DC2626',
    fontWeight: '500',
  },
});
