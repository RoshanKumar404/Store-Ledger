import React from 'react';
import { StyleSheet, Text, View, ScrollView, TouchableOpacity } from 'react-native';
import { theme } from '../../theme/tokens';
import type { ProductWithStock } from '../../db/repositories/interfaces/product.interface';
import type { CartItem } from '../../hooks/useCart';

interface FrequentChipsBarProps {
  products: ProductWithStock[];
  cartItems: CartItem[];
  onSelectProduct: (product: ProductWithStock) => void;
}

export const FrequentChipsBar = React.memo(function FrequentChipsBar({
  products,
  cartItems,
  onSelectProduct,
}: FrequentChipsBarProps) {
  if (!products || products.length === 0) return null;

  const cartMap = new Map<string, number>();
  for (const item of cartItems) {
    cartMap.set(item.productId, item.qtyMilli);
  }

  return (
    <View style={styles.container}>
      <Text style={styles.headerLabel}>FREQUENT ITEMS</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {products.map((p) => {
          const qtyInCart = cartMap.get(p.id);
          const inCart = qtyInCart !== undefined && qtyInCart > 0;
          const priceRupees = (p.price_paise / 100).toFixed(0);

          return (
            <TouchableOpacity
              key={p.id}
              style={[styles.chip, inCart && styles.chipInCart]}
              onPress={() => onSelectProduct(p)}
              activeOpacity={0.75}
            >
              {inCart ? <View style={styles.inCartIndicator} /> : null}
              <Text style={[styles.chipTitle, inCart && styles.chipTitleInCart]} numberOfLines={1}>
                {p.name}
              </Text>
              <Text style={[styles.chipPrice, inCart && styles.chipPriceInCart]}>
                ₹{priceRupees}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  headerLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: theme.colors.text.secondary,
    letterSpacing: 0.8,
    paddingHorizontal: 16,
    marginBottom: 6,
  },
  scrollContent: {
    paddingHorizontal: 16,
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chipInCart: {
    backgroundColor: '#ECFDF5',
    borderColor: theme.colors.brand.primary,
  },
  inCartIndicator: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.brand.primary,
    marginRight: 6,
  },
  chipTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.primary,
    marginRight: 6,
    maxWidth: 130,
  },
  chipTitleInCart: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
  },
  chipPrice: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.text.secondary,
  },
  chipPriceInCart: {
    color: theme.colors.brand.primary,
  },
});
