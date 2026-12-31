import React, { useState, useEffect } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, TextInput } from 'react-native';
import { parseQtyToMilli, toBaseMilli, type UnitOption } from '@kirana/shared';
import { theme } from '../../theme/tokens';
import type { CartItem } from '../../hooks/useCart';

interface CartItemRowProps {
  item: CartItem;
  onIncrement: (productId: string) => void;
  onDecrement: (productId: string) => void;
  onUpdateQty: (productId: string, newQtyMilli: number) => void;
  onUpdatePrice: (productId: string, newPricePaise: number) => void;
  onRemove: (productId: string) => void;
  onEditWeight?: (item: CartItem) => void;
  availableUnits?: UnitOption[];
  onSwitchUnit?: (item: CartItem, nextUnit: UnitOption) => void;
  canEditPrice?: boolean;
}

function formatQtyInput(qtyMilli: number): string {
  const qty = qtyMilli / 1000;
  return qty % 1 === 0 ? qty.toFixed(0) : Number(qty.toFixed(3)).toString();
}

function formatPriceInput(pricePaise: number): string {
  const rupees = pricePaise / 100;
  return pricePaise % 100 === 0 ? rupees.toFixed(0) : rupees.toFixed(2);
}

export const CartItemRow = React.memo(function CartItemRow({
  item,
  onIncrement,
  onDecrement,
  onUpdateQty,
  onUpdatePrice,
  onRemove,
  onEditWeight,
  availableUnits,
  onSwitchUnit,
  canEditPrice = true,
}: CartItemRowProps) {
  const lineTotalRupees = (item.lineTotalPaise / 100).toFixed(2);
  const isFractionalUnit = item.unit === 'kg' || item.unit === 'l';

  const [qtyText, setQtyText] = useState(() => formatQtyInput(item.qtyMilli));
  const [isEditingQty, setIsEditingQty] = useState(false);

  const [priceText, setPriceText] = useState(() => formatPriceInput(item.unitPricePaise));
  const [isEditingPrice, setIsEditingPrice] = useState(false);

  useEffect(() => {
    if (!isEditingQty) {
      setQtyText(formatQtyInput(item.qtyMilli));
    }
  }, [item.qtyMilli, item.unit, isEditingQty]);

  useEffect(() => {
    if (!isEditingPrice) {
      setPriceText(formatPriceInput(item.unitPricePaise));
    }
  }, [item.unitPricePaise, isEditingPrice]);

  const handleQtyChange = (val: string) => {
    const cleaned = val.replace(/[^0-9.]/g, '');
    setQtyText(cleaned);
    try {
      const nextMilli = parseQtyToMilli(cleaned);
      const baseMilli = toBaseMilli(nextMilli, item.unitFactorMilli);
      const discreteBaseUnits = ['pc', 'pkt', 'box', 'bottle'].includes(item.baseUnit);
      if (discreteBaseUnits && baseMilli % 1000 !== 0) return;
      onUpdateQty(item.key, nextMilli);
    } catch {
      // Keep in-progress text visible; invalid values are discarded on blur.
    }
  };

  const handleQtyBlur = () => {
    setIsEditingQty(false);
    setQtyText(formatQtyInput(item.qtyMilli));
  };

  const handlePriceChange = (val: string) => {
    const cleaned = val.replace(/[^0-9.]/g, '');
    setPriceText(cleaned);
    const parsed = parseFloat(cleaned);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      onUpdatePrice(item.key, Math.round(parsed * 100));
    }
  };

  const handlePriceBlur = () => {
    setIsEditingPrice(false);
    setPriceText(formatPriceInput(item.unitPricePaise));
  };

  return (
    <View style={styles.container}>
      {/* Top Row: Product Name + Unit Badge | Line Total + Remove */}
      <View style={styles.topRow}>
        <View style={styles.titleRow}>
          <Text style={styles.productName} numberOfLines={1}>
            {item.name}
          </Text>
          {availableUnits && availableUnits.length > 1 && onSwitchUnit ? (
            <TouchableOpacity
              style={styles.unitBadge}
              onPress={() => {
                const idx = availableUnits.findIndex((u) => u.id === item.unitId);
                const next = availableUnits[(idx + 1) % availableUnits.length]!;
                onSwitchUnit(item, next);
              }}
              accessibilityLabel={`Switch unit for ${item.name}`}
            >
              <Text style={styles.unitBadgeText}>{item.unit.toUpperCase()} ▾</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.unitBadge}>
              <Text style={styles.unitBadgeText}>{item.unit.toUpperCase()}</Text>
            </View>
          )}
          {item.unitFactorMilli !== 1000 ? (
            <Text style={{ fontSize: 11, color: theme.colors.text.muted, marginLeft: 6 }}>
              = {Number((item.baseQtyMilli / 1000).toFixed(3))} {item.baseUnit}
            </Text>
          ) : null}
        </View>

        <View style={styles.priceCol}>
          <Text style={styles.lineTotalText}>₹{lineTotalRupees}</Text>
          <TouchableOpacity
            onPress={() => onRemove(item.key)}
            style={styles.removeBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={styles.removeBtnText}>Remove</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Bottom Row: Editable Selling Price + Presets | Stepper + Direct Qty Input */}
      <View style={styles.bottomRow}>
        <View style={styles.priceEditRow}>
          <Text style={styles.currencyPrefix}>₹</Text>
          {canEditPrice ? (
            <TextInput
              style={styles.priceInput}
              value={priceText}
              onChangeText={handlePriceChange}
              onFocus={() => setIsEditingPrice(true)}
              onBlur={handlePriceBlur}
              keyboardType="decimal-pad"
              selectTextOnFocus
              accessibilityLabel={`Selling price for ${item.name}`}
            />
          ) : (
            <Text style={styles.priceReadOnlyText}>{priceText}</Text>
          )}
          <Text style={styles.perUnitLabel}>/ {item.unit}</Text>
          {isFractionalUnit && onEditWeight ? (
            <TouchableOpacity
              onPress={() => onEditWeight(item)}
              style={styles.weightPresetBtn}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Text style={styles.weightPresetText}>Presets</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.stepperContainer}>
          <TouchableOpacity
            style={styles.stepBtn}
            onPress={() => onDecrement(item.key)}
            activeOpacity={0.7}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          >
            <Text style={styles.stepBtnText}>-</Text>
          </TouchableOpacity>

          <TextInput
            style={styles.qtyInput}
            value={qtyText}
            onChangeText={handleQtyChange}
            onFocus={() => setIsEditingQty(true)}
            onBlur={handleQtyBlur}
            keyboardType={item.unit === 'pc' ? 'number-pad' : 'decimal-pad'}
            selectTextOnFocus
            accessibilityLabel={`Quantity for ${item.name}`}
          />

          <TouchableOpacity
            style={styles.stepBtn}
            onPress={() => onIncrement(item.key)}
            activeOpacity={0.7}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          >
            <Text style={styles.stepBtnText}>+</Text>
          </TouchableOpacity>
        </View>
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
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
    ...theme.shadows.card,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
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
  priceEditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  currencyPrefix: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
    marginRight: 2,
  },
  priceInput: {
    minWidth: 48,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: theme.radii.xs,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.text.primary,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  priceReadOnlyText: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.primary,
    paddingHorizontal: 4,
    paddingVertical: 2,
    fontVariant: ['tabular-nums'],
  },
  perUnitLabel: {
    fontSize: 11,
    color: theme.colors.text.secondary,
    marginLeft: 4,
  },
  weightPresetBtn: {
    marginLeft: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: theme.radii.xs,
    backgroundColor: theme.colors.brand.accentLight,
  },
  weightPresetText: {
    fontSize: 10,
    fontWeight: '600',
    color: theme.colors.brand.accentDark,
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
  qtyInput: {
    minWidth: 44,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginHorizontal: 2,
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.primary,
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.xs,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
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
