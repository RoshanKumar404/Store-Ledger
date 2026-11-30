import { useState, useEffect, useCallback, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  FlatList,
  ScrollView,
  ActivityIndicator,
  SafeAreaView,
  Platform,
  StatusBar,
  Alert,
} from 'react-native';
import { theme } from '../theme/tokens';
import { getDatabase } from '../db';
import { PosService } from '../services/pos.service';
import { useCart, CartItem } from '../hooks/useCart';
import { useSessionStore } from '../store/session.store';
import { useCan } from '../hooks/useCan';
import { CartItemRow } from '../components/pos/CartItemRow';
import { WeightModal } from '../components/pos/WeightModal';
import { CheckoutModal } from '../components/pos/CheckoutModal';
import { MyBillsModal } from '../components/pos/MyBillsModal';
import { TactilePressable } from '../components/common/TactilePressable';
import { Ionicons } from '@expo/vector-icons';
import type { ProductWithStock } from '../db/repositories/interfaces/product.interface';
import type { CheckoutResult } from '../db/repositories/interfaces/sale.interface';

type QuickPaymentMode = 'CASH' | 'UPI' | 'CREDIT';

interface SellScreenProps {
  onBack?: () => void;
  onProceedToCheckout?: (cartItems: CartItem[], totalPaise: number) => void;
}

export function SellScreen({ onBack, onProceedToCheckout }: SellScreenProps) {
  const {
    items: cartItems,
    itemCount,
    totalPaise,
    totalRupees,
    addItem,
    updateItemQty,
    incrementQty,
    decrementQty,
    removeItem,
    clearCart,
  } = useCart();

  const user = useSessionStore((state) => state.user);
  const canSellCredit = useCan('sell_credit');
  const maxDiscountPct = user?.permissions?.discount_max_pct ?? 0;

  const [frequentProducts, setFrequentProducts] = useState<ProductWithStock[]>([]);
  const [searchResults, setSearchResults] = useState<ProductWithStock[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [paymentMode, setPaymentMode] = useState<QuickPaymentMode>('CASH');
  const [discountPct, setDiscountPct] = useState<number>(0);
  const [showMyBills, setShowMyBills] = useState(false);
  const [isCartExpanded, setIsCartExpanded] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [weightModalItem, setWeightModalItem] = useState<CartItem | null>(null);
  const [checkoutModalVisible, setCheckoutModalVisible] = useState(false);
  const [completedReceipt, setCompletedReceipt] = useState<CheckoutResult | null>(null);

  const posServiceRef = useRef<PosService | null>(null);
  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);

  const getPosService = useCallback(async (): Promise<PosService> => {
    if (!posServiceRef.current) {
      const db = await getDatabase();
      posServiceRef.current = new PosService(db);
    }
    return posServiceRef.current;
  }, []);

  const loadProducts = useCallback(async () => {
    try {
      const service = await getPosService();
      const prods = await service.getFrequentProducts(24);
      setFrequentProducts(prods);
    } catch {
      // Handled silently
    } finally {
      setLoading(false);
    }
  }, [getPosService]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  // 150ms debounced product search
  useEffect(() => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
    }

    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    searchTimerRef.current = setTimeout(async () => {
      try {
        const service = await getPosService();
        const results = await service.searchProducts(trimmed);
        setSearchResults(results);
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 150);

    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }
    };
  }, [searchQuery, getPosService]);

  const handleSelectProduct = useCallback(
    (product: ProductWithStock) => {
      addItem(product);
    },
    [addItem],
  );

  const handleClearCartPrompt = useCallback(() => {
    if (cartItems.length === 0) return;
    Alert.alert('Clear Cart', 'Remove all items from current sale?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: () => {
          clearCart();
          setIsCartExpanded(false);
        },
      },
    ]);
  }, [cartItems.length, clearCart]);

  const handleOpenWeightModal = useCallback((item: CartItem) => {
    setWeightModalItem(item);
  }, []);

  const handleCloseWeightModal = useCallback(() => {
    setWeightModalItem(null);
  }, []);

  const handleConfirmWeight = useCallback(
    (productId: string, qtyMilli: number) => {
      updateItemQty(productId, qtyMilli);
    },
    [updateItemQty],
  );

  const handleCheckoutSuccess = useCallback(
    (result: CheckoutResult) => {
      clearCart();
      setIsCartExpanded(false);
      setCompletedReceipt(result);
      loadProducts();
      if (onProceedToCheckout) {
        onProceedToCheckout([], result.totalPaise);
      }
    },
    [clearCart, loadProducts, onProceedToCheckout],
  );

  const handleCompleteSale = useCallback(async () => {
    if (cartItems.length === 0 || isSubmitting) return;

    if (paymentMode === 'CREDIT') {
      setCheckoutModalVisible(true);
      return;
    }

    setIsSubmitting(true);
    try {
      const db = await getDatabase();
      const result = await db.sales.executeCheckout({
        createdBy: user?.id ?? 'owner',
        payment: paymentMode,
        items: cartItems.map((item) => {
          const unitPrice =
            discountPct > 0
              ? Math.round((item.unitPricePaise * (100 - discountPct)) / 100)
              : item.unitPricePaise;
          return {
            productId: item.productId,
            qtyMilli: item.qtyMilli,
            unitPricePaise: unitPrice,
          };
        }),
      });
      handleCheckoutSuccess(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete sale';
      Alert.alert('Checkout Failed', msg);
    } finally {
      setIsSubmitting(false);
    }
  }, [cartItems, discountPct, handleCheckoutSuccess, isSubmitting, paymentMode, user?.id]);

  const displayedProducts = searchQuery.trim().length > 0 ? searchResults : frequentProducts;

  const renderProductTile = useCallback(
    ({ item }: { item: ProductWithStock }) => {
      const inCart = cartItems.find((c) => c.productId === item.id);
      const qtyDisplay = inCart
        ? inCart.unit === 'pc'
          ? String(Math.round(inCart.qtyMilli / 1000))
          : (inCart.qtyMilli / 1000).toFixed(1)
        : null;
      const priceRupees = (item.price_paise / 100).toFixed(item.price_paise % 100 === 0 ? 0 : 2);
      const stockUnits = (item.stock_milli / 1000).toFixed(item.unit === 'pc' ? 0 : 1);
      const isOut = item.stock_milli <= 0;
      const isLow = item.stock_milli > 0 && item.stock_milli <= item.low_stock_milli;
      const dotColor = isOut
        ? theme.colors.status.outOfStock
        : isLow
          ? theme.colors.status.lowStock
          : theme.colors.status.inStock;

      return (
        <TactilePressable
          deformMode="card"
          style={[styles.productTile, inCart && styles.productTileSelected]}
          onPress={() => handleSelectProduct(item)}
          onLongPress={() => {
            if (inCart) handleOpenWeightModal(inCart);
          }}
          accessibilityLabel={`Add ${item.name}, ₹${priceRupees} per ${item.unit}`}
        >
          <View style={styles.tileTopRow}>
            <View style={styles.tileMetaLeft}>
              <View style={[styles.stockDot, { backgroundColor: dotColor }]} />
              <Text style={styles.tileUnit}>{item.unit.toUpperCase()}</Text>
            </View>
            {qtyDisplay ? (
              <View style={styles.qtyBadge}>
                <Text style={styles.qtyBadgeText}>{qtyDisplay}</Text>
              </View>
            ) : null}
          </View>

          <Text style={styles.tileName} numberOfLines={2}>
            {item.name}
          </Text>

          <View style={styles.tileBottomRow}>
            <Text style={styles.tilePrice}>₹{priceRupees}</Text>
            <Text style={[styles.tileStock, isOut && styles.tileStockOut]}>
              {stockUnits} {item.unit}
            </Text>
          </View>
        </TactilePressable>
      );
    },
    [cartItems, handleOpenWeightModal, handleSelectProduct],
  );

  const keyExtractor = useCallback((item: ProductWithStock) => item.id, []);

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header Bar */}
      <View style={styles.headerBar}>
        {onBack ? (
          <TouchableOpacity
            onPress={onBack}
            style={styles.backButton}
            accessibilityLabel="Go back"
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Ionicons name="arrow-back" size={18} color={theme.colors.text.primary} style={{ marginRight: 4 }} />
            <Text style={styles.backButtonText}>Back</Text>
          </TouchableOpacity>
        ) : null}

        <View style={styles.headerTitleGroup}>
          <Text style={styles.headerTitle}>Sell · बिल</Text>
          <Text style={styles.headerSubtitle}>Tap items to add to bill</Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.myBillsBtn}
            onPress={() => setShowMyBills(true)}
            accessibilityLabel="View my bills"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="receipt-outline" size={14} color={theme.colors.text.secondary} style={{ marginRight: 4 }} />
            <Text style={styles.myBillsBtnText}>My Bills</Text>
          </TouchableOpacity>

          {cartItems.length > 0 ? (
            <TouchableOpacity
              style={styles.clearBtn}
              onPress={handleClearCartPrompt}
              accessibilityLabel="Clear cart"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="trash-outline" size={13} color="#DC2626" style={{ marginRight: 3 }} />
              <Text style={styles.clearBtnText}>Clear</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Completed Sale Receipt Banner */}
      {completedReceipt ? (
        <View style={styles.receiptSuccessBanner}>
          <View style={styles.receiptSuccessLeft}>
            <View style={styles.receiptDot} />
            <View>
              <Text style={styles.receiptSuccessTitle}>
                Sale #{completedReceipt.saleId.slice(0, 8)} saved
              </Text>
              <Text style={styles.receiptSuccessSubtitle}>
                Total ₹{(completedReceipt.totalPaise / 100).toFixed(2)} · Outbox queued
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={styles.receiptDismissBtn}
            onPress={() => setCompletedReceipt(null)}
            accessibilityLabel="Dismiss sale receipt"
          >
            <Text style={styles.receiptDismissText}>Done</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Search Input Bar */}
      <View style={styles.searchSection}>
        <View style={styles.searchInputContainer}>
          <Ionicons name="search" size={18} color={theme.colors.text.muted} style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search items or scan barcode..."
            placeholderTextColor={theme.colors.text.muted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {isSearching ? (
            <ActivityIndicator size="small" color={theme.colors.brand.primary} />
          ) : searchQuery.length > 0 ? (
            <TouchableOpacity
              onPress={() => setSearchQuery('')}
              accessibilityLabel="Clear search"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.clearSearchText}>Clear</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Quick-Tap 2-Column Product Tile Grid */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={theme.colors.brand.primary} />
        </View>
      ) : (
        <FlatList
          data={displayedProducts}
          keyExtractor={keyExtractor}
          renderItem={renderProductTile}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.gridContent}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyTitle}>
                {searchQuery.trim() ? 'No matching items' : 'No products yet'}
              </Text>
              <Text style={styles.emptySubtitle}>
                {searchQuery.trim()
                  ? 'Try another product name or SKU.'
                  : 'Add products in Stock to start billing at the counter.'}
              </Text>
            </View>
          }
        />
      )}

      {/* Expandable Cart & 1-Tap Payment Checkout Bar */}
      <View style={styles.checkoutDock}>
        {isCartExpanded && cartItems.length > 0 ? (
          <View style={styles.cartDrawer}>
            <ScrollView style={styles.cartDrawerScroll}>
              {cartItems.map((item) => (
                <CartItemRow
                  key={item.productId}
                  item={item}
                  onIncrement={incrementQty}
                  onDecrement={decrementQty}
                  onRemove={removeItem}
                  onEditWeight={handleOpenWeightModal}
                />
              ))}
            </ScrollView>
          </View>
        ) : null}

        {/* Summary & Expand Toggle */}
        <View style={styles.checkoutSummaryRow}>
          <TouchableOpacity
            onPress={() => {
              if (cartItems.length > 0) setIsCartExpanded((prev) => !prev);
            }}
            disabled={cartItems.length === 0}
            style={styles.summaryTapArea}
            accessibilityLabel={isCartExpanded ? 'Hide cart items' : 'View cart items'}
          >
            <Text style={styles.checkoutTotal}>
              {itemCount} {itemCount === 1 ? 'item' : 'items'} · ₹{totalRupees}
            </Text>
            {cartItems.length > 0 ? (
              <Text style={styles.expandLink}>
                {isCartExpanded ? 'Hide bill' : 'View bill'}
              </Text>
            ) : null}
          </TouchableOpacity>
        </View>

        {/* Optional Discount Selector (§FE-28, maxDiscountPct) */}
        {maxDiscountPct > 0 && cartItems.length > 0 ? (
          <View style={styles.discountContainer}>
            <Text style={styles.discountLabel}>Discount (Max {maxDiscountPct}%):</Text>
            <View style={styles.discountPillRow}>
              {[0, 5, 10, maxDiscountPct]
                .filter((v, i, a) => v <= maxDiscountPct && a.indexOf(v) === i)
                .map((pct) => (
                  <TouchableOpacity
                    key={pct}
                    style={[
                      styles.discountPill,
                      discountPct === pct && styles.discountPillActive,
                    ]}
                    onPress={() => {
                      if (pct <= maxDiscountPct) {
                        setDiscountPct(pct);
                      }
                    }}
                  >
                    <Text
                      style={[
                        styles.discountPillText,
                        discountPct === pct && styles.discountPillTextActive,
                      ]}
                    >
                      {pct === 0 ? '0%' : `${pct}%`}
                    </Text>
                  </TouchableOpacity>
                ))}
            </View>
          </View>
        ) : null}

        {/* Payment Mode Pills + Complete Sale CTA */}
        <View style={styles.paymentActionRow}>
          <View style={styles.paymentPills}>
            {(
              [
                { id: 'CASH' as const, label: 'Cash' },
                { id: 'UPI' as const, label: 'UPI' },
                ...(canSellCredit ? [{ id: 'CREDIT' as const, label: 'Udhaar' }] : []),
              ] as Array<{ id: QuickPaymentMode; label: string }>
            ).map((mode) => {
              const active = paymentMode === mode.id;
              return (
                <TouchableOpacity
                  key={mode.id}
                  style={[styles.modePill, active && styles.modePillActive]}
                  onPress={() => setPaymentMode(mode.id)}
                  accessibilityLabel={`Pay by ${mode.label}`}
                  accessibilityState={{ selected: active }}
                >
                  <Text style={[styles.modePillText, active && styles.modePillTextActive]}>
                    {mode.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <TactilePressable
            deformMode="button"
            style={[
              styles.chargeBtn,
              (cartItems.length === 0 || isSubmitting) && styles.chargeBtnDisabled,
            ]}
            onPress={handleCompleteSale}
            disabled={cartItems.length === 0 || isSubmitting}
            accessibilityLabel="Complete sale"
          >
            {isSubmitting ? (
              <ActivityIndicator size="small" color={theme.colors.text.inverse} />
            ) : (
              <Text style={styles.chargeBtnText}>
                {paymentMode === 'CREDIT' ? 'Choose Customer' : 'Complete Sale'}
              </Text>
            )}
          </TactilePressable>
        </View>
      </View>

      {/* Fractional Weight Modal for kg / l */}
      <WeightModal
        visible={Boolean(weightModalItem)}
        item={weightModalItem}
        onClose={handleCloseWeightModal}
        onConfirm={handleConfirmWeight}
      />

      {/* Checkout Modal (used for Udhaar customer selection) */}
      <CheckoutModal
        visible={checkoutModalVisible}
        totalPaise={totalPaise}
        cartItems={cartItems}
        onClose={() => setCheckoutModalVisible(false)}
        onSuccess={handleCheckoutSuccess}
      />

      {/* My Bills Modal (§FE-28) */}
      <MyBillsModal
        visible={showMyBills}
        onClose={() => setShowMyBills(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight ? StatusBar.currentHeight + 12 : 40) : 16,
    paddingBottom: 12,
    backgroundColor: theme.colors.surface.card,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.surface.border,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 12,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface.input,
  },
  backButtonText: {
    fontSize: 14,
    fontWeight: '500',
    color: theme.colors.text.primary,
  },
  headerTitleGroup: {
    flex: 1,
    marginRight: 12,
  },
  headerTitle: {
    fontFamily: theme.typography.fontFamily.bold,
    fontSize: 18,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  headerSubtitle: {
    fontSize: 12,
    color: theme.colors.text.secondary,
  },
  myBillsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
  },
  myBillsBtnText: {
    color: theme.colors.text.primary,
    fontSize: 12,
    fontWeight: '600',
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: theme.radii.md,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  clearBtnText: {
    color: '#B91C1C',
    fontSize: 12,
    fontWeight: '600',
  },
  discountContainer: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    backgroundColor: '#FFFFFF',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.surface.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  discountLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  discountPillRow: {
    flexDirection: 'row',
    gap: 6,
  },
  discountPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
  },
  discountPillActive: {
    backgroundColor: theme.colors.brand.primary,
    borderColor: theme.colors.brand.primary,
  },
  discountPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  discountPillTextActive: {
    color: '#FFFFFF',
  },
  searchSection: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: theme.colors.surface.card,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.surface.border,
  },
  searchInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surface.input,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: theme.colors.text.primary,
    padding: 0,
  },
  clearSearchText: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    fontWeight: '600',
    marginLeft: 8,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  gridContent: {
    padding: 12,
    paddingBottom: 230,
  },
  gridRow: {
    gap: 10,
    marginBottom: 10,
  },
  productTile: {
    flex: 1,
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    borderCurve: 'continuous',
    padding: 14,
    minHeight: 112,
    justifyContent: 'space-between',
    ...theme.hairlines.card,
    ...theme.shadows.card,
  },
  productTileSelected: {
    borderColor: theme.colors.brand.primary,
    borderWidth: 1.5,
    backgroundColor: theme.colors.brand.primaryLight,
  },
  tileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  tileMetaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stockDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  tileUnit: {
    fontSize: 10,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  qtyBadge: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.sm,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  qtyBadgeText: {
    color: theme.colors.text.inverse,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  tileName: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text.primary,
    marginBottom: 8,
    lineHeight: 19,
  },
  tileBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tilePrice: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: theme.colors.brand.primary,
  },
  tileStock: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    color: theme.colors.text.muted,
  },
  tileStockOut: {
    color: '#B91C1C',
    fontWeight: '600',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 56,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 13,
    color: theme.colors.text.secondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  checkoutDock: {
    position: 'absolute',
    bottom: 84,
    left: 12,
    right: 12,
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.xl,
    padding: 14,
    ...theme.hairlines.card,
    ...theme.shadows.dock,
  },
  cartDrawer: {
    maxHeight: 200,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.surface.border,
    marginBottom: 10,
    paddingBottom: 6,
  },
  cartDrawerScroll: {
    maxHeight: 190,
  },
  checkoutSummaryRow: {
    marginBottom: 10,
  },
  summaryTapArea: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  checkoutTotal: {
    fontSize: 17,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: theme.colors.text.primary,
  },
  expandLink: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.brand.amberDark,
  },
  paymentActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  paymentPills: {
    flexDirection: 'row',
    gap: 6,
  },
  modePill: {
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
  },
  modePillActive: {
    backgroundColor: theme.colors.brand.amberLight,
    borderColor: theme.colors.brand.amber,
  },
  modePillText: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.text.secondary,
  },
  modePillTextActive: {
    color: theme.colors.brand.amberDark,
    fontWeight: '700',
  },
  chargeBtn: {
    flex: 1,
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 42,
    borderRadius: theme.radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chargeBtnDisabled: {
    backgroundColor: theme.colors.surface.input,
  },
  chargeBtnText: {
    color: theme.colors.text.inverse,
    fontSize: 14,
    fontWeight: '600',
  },
  receiptSuccessBanner: {
    backgroundColor: theme.colors.brand.primaryLight,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.surface.border,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  receiptSuccessLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  receiptDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.status.synced,
  },
  receiptSuccessTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.brand.primaryDark,
  },
  receiptSuccessSubtitle: {
    fontSize: 11,
    color: theme.colors.brand.primary,
    marginTop: 2,
  },
  receiptDismissBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.md,
    ...theme.hairlines.button,
  },
  receiptDismissText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.brand.primaryDark,
  },
});
