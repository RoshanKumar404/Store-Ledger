import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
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
import { CustomerService } from '../services/customer.service';
import { runSyncCycle, subscribeToSyncUpdates } from '../services/sync.service';
import { useCart, CartItem } from '../hooks/useCart';
import { useSessionStore } from '../store/session.store';
import { useCan } from '../hooks/useCan';
import { CartItemRow } from '../components/pos/CartItemRow';
import { WeightModal } from '../components/pos/WeightModal';
import { CheckoutModal } from '../components/pos/CheckoutModal';
import { MyBillsModal } from '../components/pos/MyBillsModal';
import { ReceiptModal } from '../components/pos/ReceiptModal';
import { TactilePressable } from '../components/common/TactilePressable';
import { Ionicons } from '@expo/vector-icons';
import {
  unitsFor,
  toBaseMilli,
  parseQtyToMilli,
  formatMixedStock,
  type UnitOption,
} from '@kirana/shared';
import type { ProductWithStock } from '../db/repositories/interfaces/product.interface';
import type { CustomerWithBalance } from '../db/repositories/interfaces/customer.interface';
import type { CheckoutResult } from '../db/repositories/interfaces/sale.interface';

type QuickPaymentMode = 'CASH' | 'UPI' | 'CREDIT';

function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseBillDateToTimestamp(dateStr: string): number {
  const trimmed = dateStr.trim();
  if (!trimmed || trimmed === getTodayDateString()) {
    return Date.now();
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return Date.now();
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const parsed = new Date(year, month, day, 12, 0, 0, 0);
  if (Number.isNaN(parsed.getTime())) {
    return Date.now();
  }
  return parsed.getTime();
}

interface SellScreenProps {
  onBack?: () => void;
  onOpenAccount?: () => void;
  onProceedToCheckout?: (cartItems: CartItem[], totalPaise: number) => void;
}

export function SellScreen({ onBack, onOpenAccount, onProceedToCheckout }: SellScreenProps) {
  const {
    items: cartItems,
    itemCount,
    totalPaise,
    totalRupees,
    addItem,
    updateItemQty,
    updateItemPrice,
    incrementQty,
    decrementQty,
    switchItemUnit,
    removeItem,
    clearCart,
    baseQtyForProduct,
  } = useCart();

  const user = useSessionStore((state) => state.user);
  const canSellCredit = useCan('sell_credit');
  const canEditPrice = useCan('verify_sales');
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
  const [lastSavedBillNumber, setLastSavedBillNumber] = useState<string | null>(null);

  // Horizontal Scroll vs Grid layout toggle & Cards vs Form mode
  const [isHorizontalScroll, setIsHorizontalScroll] = useState(true);
  const [salesLayout, setSalesLayout] = useState<'CARDS' | 'FORM'>('CARDS');
  const [selectedFormProduct, setSelectedFormProduct] = useState<ProductWithStock | null>(null);
  const [selectedFormUnitId, setSelectedFormUnitId] = useState<string | null>(null);
  const [lastUsedUnitByProduct, setLastUsedUnitByProduct] = useState<Record<string, string | null>>({});
  const [formQtyText, setFormQtyText] = useState('1');
  const [formPriceText, setFormPriceText] = useState('');

  // Bill Form state (Bill No., Date, Customer)
  const [billNumber, setBillNumber] = useState<string>('D1-000001');
  const [billDate, setBillDate] = useState<string>(() => getTodayDateString());
  const [customers, setCustomers] = useState<CustomerWithBalance[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerWithBalance | null>(null);
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [showNewCustomerInline, setShowNewCustomerInline] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [isCreatingCustomer, setIsCreatingCustomer] = useState(false);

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
      const db = await getDatabase();
      await db.syncState.repairCountersFromPulled().catch(() => {});
      const service = await getPosService();
      const custService = new CustomerService(db);
      const [prods, deviceCode, billSeqStr, customerList, savedLayout] = await Promise.all([
        service.getFrequentProducts(24),
        db.syncState.getDeviceCode(),
        db.syncState.get('bill_seq'),
        custService.getCustomers(),
        db.syncState.get('sales_layout_mode'),
      ]);
      const nextSeq = (parseInt(billSeqStr ?? '0', 10) || 0) + 1;
      setFrequentProducts(prods);
      setBillNumber(`${deviceCode}-${String(nextSeq).padStart(6, '0')}`);
      setCustomers(customerList);
      if (savedLayout === 'FORM' || savedLayout === 'CARDS') {
        setSalesLayout(savedLayout);
      }
    } catch {
      // Handled silently
    } finally {
      setLoading(false);
    }
  }, [getPosService]);

  useEffect(() => {
    loadProducts();
    return subscribeToSyncUpdates(() => {
      loadProducts();
    });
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
    (product: ProductWithStock, pickedUnit?: UnitOption) => {
      // TODO: decide: warn-and-confirm instead of block
      if (product.stock_milli <= 0) {
        Alert.alert('Out of Stock', `${product.name} has 0 stock. Stock cannot go negative.`);
        return;
      }
      const availableUnits = unitsFor(product);
      const preferredId = pickedUnit ? pickedUnit.id : lastUsedUnitByProduct[product.id];
      const unit =
        pickedUnit ??
        availableUnits.find((u) => u.id === preferredId) ??
        availableUnits[0]!;

      let addBase: number;
      try {
        addBase = toBaseMilli(1000, unit.factorMilli);
      } catch {
        Alert.alert('Invalid Unit', 'Unit conversion factor is invalid.');
        return;
      }
      const inCart = baseQtyForProduct(product.id);
      if (inCart + addBase > product.stock_milli) {
        Alert.alert(
          'Insufficient Stock',
          `Only ${formatMixedStock(product.stock_milli, product.unit, product.units ?? [])} of ${product.name} available.`,
        );
        return;
      }
      setLastUsedUnitByProduct((prev) => ({ ...prev, [product.id]: unit.id }));
      addItem(product, 1000, unit);
    },
    [addItem, baseQtyForProduct, lastUsedUnitByProduct],
  );

  const unitsForCartProduct = useCallback(
    (productId: string): UnitOption[] | undefined => {
      const prod =
        frequentProducts.find((p) => p.id === productId) ??
        searchResults.find((p) => p.id === productId);
      if (!prod) return undefined;
      return unitsFor(prod);
    },
    [frequentProducts, searchResults],
  );

  const handleSwitchCartUnit = useCallback(
    (item: CartItem, nextUnit: UnitOption) => {
      let nextBase: number;
      try {
        nextBase = toBaseMilli(item.qtyMilli, nextUnit.factorMilli, item.baseUnit);
      } catch {
        Alert.alert('Invalid Quantity', `Cannot convert ${item.qtyMilli / 1000} ${nextUnit.name} to whole ${item.baseUnit}.`);
        return;
      }
      const otherLinesBase = baseQtyForProduct(item.productId) - item.baseQtyMilli;
      if (otherLinesBase + nextBase > item.stockMilli) {
        const prod =
          frequentProducts.find((p) => p.id === item.productId) ??
          searchResults.find((p) => p.id === item.productId);
        const availText = prod
          ? formatMixedStock(prod.stock_milli, prod.unit, prod.units ?? [])
          : `${Number((item.stockMilli / 1000).toFixed(3))} ${item.baseUnit}`;
        Alert.alert('Insufficient Stock', `Only ${availText} of ${item.name} available.`);
        return;
      }
      switchItemUnit(item.key, nextUnit);
    },
    [baseQtyForProduct, frequentProducts, searchResults, switchItemUnit],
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

  const handleCreateInlineCustomer = useCallback(async () => {
    const trimmedName = newCustomerName.trim();
    if (!trimmedName) {
      Alert.alert('Customer Name Required', 'Please enter a customer name.');
      return;
    }
    setIsCreatingCustomer(true);
    try {
      const db = await getDatabase();
      const custService = new CustomerService(db);
      const newId = await custService.createCustomer({
        name: trimmedName,
        phone: newCustomerPhone.trim() || null,
      });
      const updated = await custService.getCustomers();
      setCustomers(updated);
      const created = updated.find((c) => c.id === newId) ?? null;
      setSelectedCustomer(created);
      setShowNewCustomerInline(false);
      setShowCustomerPicker(false);
      setNewCustomerName('');
      setNewCustomerPhone('');
      setCustomerSearch('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to add customer';
      Alert.alert('Error', msg);
    } finally {
      setIsCreatingCustomer(false);
    }
  }, [newCustomerName, newCustomerPhone]);

  const handleCheckoutSuccess = useCallback(
    (result: CheckoutResult) => {
      setLastSavedBillNumber(billNumber);
      clearCart();
      setIsCartExpanded(false);
      setSelectedCustomer(null);
      setShowCustomerPicker(false);
      setBillDate(getTodayDateString());
      setCompletedReceipt(result);
      loadProducts();
      runSyncCycle().catch(() => {});
      if (onProceedToCheckout) {
        onProceedToCheckout([], result.totalPaise);
      }
    },
    [billNumber, clearCart, loadProducts, onProceedToCheckout],
  );

  const handleCompleteSale = useCallback(async () => {
    if (cartItems.length === 0 || isSubmitting) return;

    if (paymentMode === 'CREDIT' && !selectedCustomer) {
      setCheckoutModalVisible(true);
      return;
    }

    setIsSubmitting(true);
    try {
      const db = await getDatabase();
      const soldAt = parseBillDateToTimestamp(billDate);
      const result = await db.sales.executeCheckout({
        customerId: selectedCustomer?.id ?? null,
        createdBy: user?.id ?? 'owner',
        payment: paymentMode,
        soldAt,
        items: cartItems.map((item) => {
          const unitPrice =
            discountPct > 0
              ? Math.round((item.unitPricePaise * (100 - discountPct)) / 100)
              : item.unitPricePaise;
          return {
            productId: item.productId,
            qtyMilli: item.qtyMilli,
            unitPricePaise: unitPrice,
            unitId: item.unitId,
            unitName: item.unitName,
            unitFactorMilli: item.unitFactorMilli,
            baseQtyMilli: item.baseQtyMilli,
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
  }, [
    billDate,
    cartItems,
    discountPct,
    handleCheckoutSuccess,
    isSubmitting,
    paymentMode,
    selectedCustomer,
    user?.id,
  ]);

  const handleToggleSalesLayout = useCallback(async () => {
    const next: 'CARDS' | 'FORM' = salesLayout === 'CARDS' ? 'FORM' : 'CARDS';
    setSalesLayout(next);
    setSelectedFormProduct(null);
    try {
      const db = await getDatabase();
      await db.syncState.set('sales_layout_mode', next);
    } catch {
      // ignore
    }
  }, [salesLayout]);

  const handleSelectFormProduct = useCallback((prod: ProductWithStock) => {
    const unitList = unitsFor(prod);
    const defaultUnit = unitList[0]!;
    setSelectedFormProduct(prod);
    setSelectedFormUnitId(defaultUnit.id);
    setFormQtyText('1');
    setFormPriceText(
      (defaultUnit.pricePaise / 100).toFixed(defaultUnit.pricePaise % 100 === 0 ? 0 : 2),
    );
    setSearchQuery('');
  }, []);

  const selectedFormUnit = useMemo<UnitOption | null>(() => {
    if (!selectedFormProduct) return null;
    const list = unitsFor(selectedFormProduct);
    return list.find((u) => u.id === selectedFormUnitId) ?? list[0]!;
  }, [selectedFormProduct, selectedFormUnitId]);

  const handleSelectFormUnit = useCallback((unit: UnitOption) => {
    setSelectedFormUnitId(unit.id);
    setFormPriceText(
      (unit.pricePaise / 100).toFixed(unit.pricePaise % 100 === 0 ? 0 : 2),
    );
  }, []);

  const handleAddFormProductToBill = useCallback(() => {
    if (!selectedFormProduct || !selectedFormUnit) return;
    let qtyMilli: number;
    try {
      qtyMilli = parseQtyToMilli(formQtyText);
    } catch (err: any) {
      Alert.alert('Invalid Quantity', err?.message || 'Please enter a valid quantity.');
      return;
    }

    let baseQtyMilli: number;
    try {
      baseQtyMilli = toBaseMilli(qtyMilli, selectedFormUnit.factorMilli);
    } catch {
      Alert.alert('Invalid Fraction', 'Quantity cannot produce a fractional base unit.');
      return;
    }
    if (
      ['pc', 'pkt', 'box', 'bottle'].includes(selectedFormProduct.unit) &&
      baseQtyMilli % 1000 !== 0
    ) {
      Alert.alert('Invalid Quantity', `Quantity must resolve to a whole ${selectedFormProduct.unit} count.`);
      return;
    }

    const inCartBase = baseQtyForProduct(selectedFormProduct.id);
    if (selectedFormProduct.stock_milli < inCartBase + baseQtyMilli) {
      Alert.alert(
        'Insufficient Stock',
        `${selectedFormProduct.name} only has ${formatMixedStock(
          selectedFormProduct.stock_milli,
          selectedFormProduct.unit,
          selectedFormProduct.units ?? [],
        )} left.`,
      );
      return;
    }

    addItem(selectedFormProduct, qtyMilli, selectedFormUnit);
    const lineKey = `${selectedFormProduct.id}:${selectedFormUnit.id ?? 'base'}`;
    if (canEditPrice) {
      const parsedPrice = parseFloat(formPriceText);
      if (!isNaN(parsedPrice) && parsedPrice >= 0) {
        updateItemPrice(lineKey, Math.round(parsedPrice * 100));
      }
    }
    setSelectedFormProduct(null);
    setSelectedFormUnitId(null);
    setFormQtyText('1');
  }, [
    selectedFormProduct,
    selectedFormUnit,
    formQtyText,
    formPriceText,
    baseQtyForProduct,
    addItem,
    canEditPrice,
    updateItemPrice,
  ]);

  const displayedProducts = searchQuery.trim().length > 0 ? searchResults : frequentProducts;

  const horizontalColumns = useMemo(() => {
    const cols: ProductWithStock[][] = [];
    const rows = 5; // 5 stacked items per horizontal column
    for (let i = 0; i < displayedProducts.length; i += rows) {
      cols.push(displayedProducts.slice(i, i + rows));
    }
    return cols;
  }, [displayedProducts]);

  const renderSingleTile = useCallback(
    (item: ProductWithStock, isHorizontal: boolean) => {
      const inCart = cartItems.find((c) => c.productId === item.id);
      const isDiscrete = ['pc', 'pkt', 'box', 'bottle'].includes(item.unit);
      const qtyDisplay = inCart
        ? isDiscrete
          ? String(Math.round(inCart.qtyMilli / 1000))
          : (inCart.qtyMilli / 1000).toFixed(1)
        : null;
      const priceRupees = (item.price_paise / 100).toFixed(item.price_paise % 100 === 0 ? 0 : 2);
      const stockUnits = (item.stock_milli / 1000).toFixed(isDiscrete ? 0 : 1);
      const isOut = item.stock_milli <= 0;
      const isLow = item.stock_milli > 0 && item.stock_milli <= item.low_stock_milli;
      const dotColor = isOut
        ? theme.colors.status.outOfStock
        : isLow
          ? theme.colors.status.lowStock
          : theme.colors.status.inStock;

      return (
        <TactilePressable
          key={item.id}
          deformMode="card"
          style={[
            styles.productTile,
            isHorizontal ? styles.productTileHorizontal : styles.productTileGrid,
            inCart && styles.productTileSelected,
          ]}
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

          <Text style={styles.tileName} numberOfLines={1} ellipsizeMode="tail">
            {item.name}
          </Text>

          <View style={styles.tileBottomRow}>
            <Text style={styles.tilePrice}>₹{priceRupees}</Text>
            <Text style={[styles.tileStock, isOut && styles.tileStockOut]} numberOfLines={1}>
              {item.units && item.units.length > 0
                ? formatMixedStock(item.stock_milli, item.unit, item.units)
                : `${stockUnits} ${item.unit}`}
            </Text>
          </View>
        </TactilePressable>
      );
    },
    [cartItems, handleOpenWeightModal, handleSelectProduct],
  );

  const keyExtractor = useCallback((item: ProductWithStock) => item.id, []);

  const [isSyncingNow, setIsSyncingNow] = useState(false);
  const syncStatus = useSessionStore((state) => state.syncStatus);
  const pendingOpsCount = useSessionStore((state) => state.pendingOpsCount);

  const handleManualSync = useCallback(async () => {
    if (isSyncingNow) return;
    setIsSyncingNow(true);
    try {
      await runSyncCycle();
      await loadProducts();
    } finally {
      setIsSyncingNow(false);
    }
  }, [isSyncingNow, loadProducts]);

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
          <Text style={styles.headerTitle} numberOfLines={1}>Sell</Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <TouchableOpacity
            style={[
              styles.myBillsBtn,
              syncStatus === 'NEEDS_ATTENTION' && { borderColor: '#DC2626', backgroundColor: '#FEF2F2' },
              pendingOpsCount > 0 && syncStatus !== 'NEEDS_ATTENTION' && { borderColor: '#D97706', backgroundColor: '#FFFBEB' },
            ]}
            onPress={handleManualSync}
            accessibilityLabel="Sync and retry pending sales"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons
              name={isSyncingNow ? 'sync' : syncStatus === 'NEEDS_ATTENTION' ? 'alert-circle-outline' : 'cloud-done-outline'}
              size={14}
              color={syncStatus === 'NEEDS_ATTENTION' ? '#DC2626' : pendingOpsCount > 0 ? '#D97706' : theme.colors.text.secondary}
              style={{ marginRight: 4 }}
            />
            <Text
              style={[
                styles.myBillsBtnText,
                syncStatus === 'NEEDS_ATTENTION' && { color: '#DC2626' },
                pendingOpsCount > 0 && syncStatus !== 'NEEDS_ATTENTION' && { color: '#D97706' },
              ]}
            >
              {isSyncingNow
                ? 'Syncing'
                : syncStatus === 'NEEDS_ATTENTION'
                  ? 'Retry'
                  : pendingOpsCount > 0
                    ? `Sync (${pendingOpsCount})`
                    : 'Sync'}
            </Text>
          </TouchableOpacity>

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

          {onOpenAccount ? (
            <TouchableOpacity
              onPress={onOpenAccount}
              accessibilityLabel="Open staff profile and settings"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: theme.colors.surface.input,
                borderWidth: 1,
                borderColor: theme.colors.surface.border,
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Ionicons name="person-outline" size={20} color={theme.colors.text.primary} />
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
                Bill {lastSavedBillNumber ?? completedReceipt.saleId.slice(0, 8)} saved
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

      {/* Search Input Bar & Layout Toggle */}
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

          {salesLayout === 'CARDS' ? (
            <TouchableOpacity
              style={styles.viewToggleBtn}
              onPress={() => setIsHorizontalScroll((prev) => !prev)}
              accessibilityLabel="Toggle item sheet layout"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons
                name={isHorizontalScroll ? 'grid-outline' : 'swap-horizontal-outline'}
                size={18}
                color={theme.colors.brand.primary}
              />
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            style={styles.layoutModePill}
            onPress={handleToggleSalesLayout}
            accessibilityLabel="Switch between Cards and Normal Form billing"
          >
            <Text style={styles.layoutModePillText}>
              {salesLayout === 'CARDS' ? 'Form' : 'Cards'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Quick-Tap Horizontally Scrollable Item Sheet / Grid / Normal Form */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={theme.colors.brand.primary} />
        </View>
      ) : salesLayout === 'FORM' ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.formModeContent} keyboardShouldPersistTaps="handled">
          {selectedFormProduct ? (
            <View style={styles.formEntryCard}>
              <View style={styles.formEntryHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.formProductTitle}>{selectedFormProduct.name}</Text>
                  <Text style={styles.formProductSub}>
                    Stock: {Number((selectedFormProduct.stock_milli / 1000).toFixed(2))} {selectedFormProduct.unit} · Base ₹
                    {(selectedFormProduct.price_paise / 100).toFixed(selectedFormProduct.price_paise % 100 === 0 ? 0 : 2)}/{selectedFormProduct.unit}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setSelectedFormProduct(null)}>
                  <Text style={styles.clearSearchText}>Change</Text>
                </TouchableOpacity>
              </View>

              {selectedFormProduct && unitsFor(selectedFormProduct).length > 1 ? (
                <View style={styles.formUnitRow}>
                  {unitsFor(selectedFormProduct).map((u) => {
                    const active = u.id === (selectedFormUnit?.id ?? null);
                    return (
                      <TouchableOpacity
                        key={u.id ?? 'base'}
                        style={[styles.formUnitChip, active && styles.formUnitChipActive]}
                        onPress={() => handleSelectFormUnit(u)}
                      >
                        <Text style={[styles.formUnitText, active && styles.formUnitTextActive]}>
                          {u.id
                            ? `${u.name} (×${Number((u.factorMilli / 1000).toFixed(3))})`
                            : u.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ) : null}

              <View style={styles.formInputsRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.formFieldLabel}>
                    Quantity ({selectedFormUnit?.name ?? selectedFormProduct.unit})
                  </Text>
                  <TextInput
                    style={styles.formFieldInput}
                    value={formQtyText}
                    onChangeText={setFormQtyText}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.formFieldLabel}>
                    Price (₹ / {selectedFormUnit?.name ?? selectedFormProduct.unit})
                  </Text>
                  {canEditPrice ? (
                    <TextInput
                      style={styles.formFieldInput}
                      value={formPriceText}
                      onChangeText={setFormPriceText}
                      keyboardType="decimal-pad"
                      selectTextOnFocus
                    />
                  ) : (
                    <View style={[styles.formFieldInput, { backgroundColor: '#F1F5F9', justifyContent: 'center' }]}>
                      <Text style={{ fontSize: 15, fontWeight: '700', color: theme.colors.text.secondary }}>
                        ₹{formPriceText}
                      </Text>
                    </View>
                  )}
                </View>
                <TouchableOpacity style={styles.formAddBtn} onPress={handleAddFormProductToBill}>
                  <Text style={styles.formAddBtnText}>+ Add</Text>
                </TouchableOpacity>
              </View>
              {(() => {
                if (!selectedFormUnit || selectedFormUnit.factorMilli === 1000) return null;
                try {
                  const qMilli = parseQtyToMilli(formQtyText);
                  const baseMilli = toBaseMilli(qMilli, selectedFormUnit.factorMilli);
                  return (
                    <Text style={{ fontSize: 12, color: theme.colors.text.secondary, marginTop: 4 }}>
                      = {Number((baseMilli / 1000).toFixed(3))} {selectedFormProduct.unit}
                    </Text>
                  );
                } catch {
                  return null;
                }
              })()}
            </View>
          ) : (
            <View style={styles.formSearchResults}>
              <Text style={styles.formSectionHeading}>
                {searchQuery.trim() ? 'Matching Products' : 'Recent Products — Tap to Add'}
              </Text>
              {displayedProducts.slice(0, 12).map((p) => (
                <TouchableOpacity
                  key={p.id}
                  style={styles.formSearchRow}
                  onPress={() => handleSelectFormProduct(p)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.formSearchName}>{p.name}</Text>
                    <Text style={styles.formSearchMeta}>
                      Stock: {formatMixedStock(p.stock_milli, p.unit, p.units ?? [])}
                    </Text>
                  </View>
                  <Text style={styles.formSearchPrice}>
                    ₹{(p.price_paise / 100).toFixed(p.price_paise % 100 === 0 ? 0 : 2)}/{p.unit}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {cartItems.length > 0 ? (
            <View style={{ marginTop: 12 }}>
              <Text style={styles.formSectionHeading}>Current Bill Items ({cartItems.length})</Text>
              {cartItems.map((item) => (
                <CartItemRow
                  key={item.key}
                  item={item}
                  onIncrement={incrementQty}
                  onDecrement={decrementQty}
                  onUpdateQty={updateItemQty}
                  onUpdatePrice={updateItemPrice}
                  onRemove={removeItem}
                  onEditWeight={handleOpenWeightModal}
                  availableUnits={unitsForCartProduct(item.productId)}
                  onSwitchUnit={handleSwitchCartUnit}
                  canEditPrice={canEditPrice}
                />
              ))}
            </View>
          ) : null}
        </ScrollView>
      ) : isHorizontalScroll ? (
        <FlatList
          key="horizontal-sheet"
          data={horizontalColumns}
          keyExtractor={(_, index) => `col-${index}`}
          horizontal={true}
          showsHorizontalScrollIndicator={true}
          contentContainerStyle={styles.horizontalContent}
          renderItem={({ item: columnItems }) => (
            <View style={styles.horizontalColumn}>
              {columnItems.map((product: ProductWithStock) => renderSingleTile(product, true))}
            </View>
          )}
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
      ) : (
        <FlatList
          key="grid-sheet"
          data={displayedProducts}
          keyExtractor={keyExtractor}
          renderItem={({ item }) => renderSingleTile(item, false)}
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

      {/* Expandable Bill Form & 1-Tap Payment Checkout Bar */}
      <View style={styles.checkoutDock}>
        {isCartExpanded ? (
          <View style={styles.cartDrawer}>
            <ScrollView style={styles.cartDrawerScroll} keyboardShouldPersistTaps="handled">
              {/* Bill Header Form: Numeric Bill No., Date, Customer */}
              <View style={styles.billFormCard}>
                <View style={styles.billMetaRow}>
                  <View style={styles.billNoBadge}>
                    <Text style={styles.billMetaLabel}>BILL NO.</Text>
                    <Text style={styles.billNoValue}>{billNumber}</Text>
                  </View>

                  <View style={styles.billDateBox}>
                    <Text style={styles.billMetaLabel}>DATE</Text>
                    <TextInput
                      style={styles.billDateInput}
                      value={billDate}
                      onChangeText={setBillDate}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor={theme.colors.text.muted}
                      maxLength={10}
                      accessibilityLabel="Bill date"
                    />
                  </View>
                </View>

                <View style={styles.customerRow}>
                  <TouchableOpacity
                    style={styles.customerSelectBtn}
                    onPress={() => setShowCustomerPicker((prev) => !prev)}
                    activeOpacity={0.75}
                    accessibilityLabel="Choose customer for bill"
                  >
                    <Ionicons
                      name="person-outline"
                      size={15}
                      color={selectedCustomer ? theme.colors.brand.accentDark : theme.colors.text.secondary}
                    />
                    <Text
                      style={[
                        styles.customerSelectText,
                        selectedCustomer && styles.customerSelectTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {selectedCustomer
                        ? `${selectedCustomer.name}${selectedCustomer.phone ? ` (${selectedCustomer.phone})` : ''}`
                        : 'Add Customer (Optional · Walk-in)'}
                    </Text>
                    <Ionicons
                      name={showCustomerPicker ? 'chevron-up' : 'chevron-down'}
                      size={15}
                      color={theme.colors.text.muted}
                    />
                  </TouchableOpacity>

                  {selectedCustomer ? (
                    <TouchableOpacity
                      style={styles.clearCustomerBtn}
                      onPress={() => setSelectedCustomer(null)}
                      accessibilityLabel="Clear selected customer"
                    >
                      <Ionicons name="close" size={15} color={theme.colors.text.secondary} />
                    </TouchableOpacity>
                  ) : null}
                </View>

                {showCustomerPicker ? (
                  <View style={styles.customerDropdown}>
                    <View style={styles.customerSearchRow}>
                      <TextInput
                        style={styles.customerSearchInput}
                        placeholder="Search customer name or phone..."
                        placeholderTextColor={theme.colors.text.muted}
                        value={customerSearch}
                        onChangeText={setCustomerSearch}
                      />
                      <TouchableOpacity
                        style={styles.newCustToggleBtn}
                        onPress={() => setShowNewCustomerInline((prev) => !prev)}
                      >
                        <Text style={styles.newCustToggleText}>
                          {showNewCustomerInline ? 'List' : '+ New'}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {showNewCustomerInline ? (
                      <View style={styles.newCustForm}>
                        <TextInput
                          style={styles.newCustInput}
                          placeholder="Customer name *"
                          placeholderTextColor={theme.colors.text.muted}
                          value={newCustomerName}
                          onChangeText={setNewCustomerName}
                        />
                        <TextInput
                          style={styles.newCustInput}
                          placeholder="Phone (optional)"
                          placeholderTextColor={theme.colors.text.muted}
                          value={newCustomerPhone}
                          onChangeText={setNewCustomerPhone}
                          keyboardType="phone-pad"
                        />
                        <TouchableOpacity
                          style={styles.newCustSaveBtn}
                          onPress={handleCreateInlineCustomer}
                          disabled={isCreatingCustomer}
                        >
                          {isCreatingCustomer ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <Text style={styles.newCustSaveText}>Save & Use Customer</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={styles.customerListBox}>
                        {customers
                          .filter((c) => {
                            const q = customerSearch.trim().toLowerCase();
                            if (!q) return true;
                            return (
                              c.name.toLowerCase().includes(q) ||
                              (c.phone && c.phone.includes(q))
                            );
                          })
                          .slice(0, 6)
                          .map((c) => (
                            <TouchableOpacity
                              key={c.id}
                              style={styles.customerOption}
                              onPress={() => {
                                setSelectedCustomer(c);
                                setShowCustomerPicker(false);
                                setCustomerSearch('');
                              }}
                            >
                              <Text style={styles.customerOptionName}>{c.name}</Text>
                              {c.phone ? (
                                <Text style={styles.customerOptionPhone}>{c.phone}</Text>
                              ) : null}
                            </TouchableOpacity>
                          ))}
                      </View>
                    )}
                  </View>
                ) : null}
              </View>

              {/* Editable Line Items (Direct Total Pieces & Editable Selling Price) */}
              {cartItems.length === 0 ? (
                <Text style={styles.emptyBillHint}>
                  Tap any product tile above to add items to Bill {billNumber}
                </Text>
              ) : (
                cartItems.map((item) => (
                  <CartItemRow
                    key={item.key}
                    item={item}
                    onIncrement={incrementQty}
                    onDecrement={decrementQty}
                    onUpdateQty={updateItemQty}
                    onUpdatePrice={updateItemPrice}
                    onRemove={removeItem}
                    onEditWeight={handleOpenWeightModal}
                    availableUnits={unitsForCartProduct(item.productId)}
                    onSwitchUnit={handleSwitchCartUnit}
                    canEditPrice={canEditPrice}
                  />
                ))
              )}
            </ScrollView>
          </View>
        ) : null}

        {/* Summary & Expand Toggle */}
        <View style={styles.checkoutSummaryRow}>
          <TouchableOpacity
            onPress={() => setIsCartExpanded((prev) => !prev)}
            style={styles.summaryTapArea}
            accessibilityLabel={isCartExpanded ? 'Hide bill form' : 'Open bill form'}
          >
            <Text style={styles.checkoutTotal}>
              {itemCount} {itemCount === 1 ? 'item' : 'items'} · ₹{totalRupees}
            </Text>
            <View style={styles.billFormTogglePill}>
              <Text style={styles.expandLink}>
                {isCartExpanded ? `Hide Bill ${billNumber}` : `Bill Form ${billNumber}`}
              </Text>
            </View>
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
              <Text
                style={[
                  styles.chargeBtnText,
                  (cartItems.length === 0 || isSubmitting) && styles.chargeBtnTextDisabled,
                ]}
              >
                {paymentMode === 'CREDIT' && !selectedCustomer ? 'Choose Customer' : 'Complete Sale'}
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

      {/* Post-Checkout Receipt Screen (§FE-2) */}
      <ReceiptModal
        visible={!!completedReceipt}
        saleId={completedReceipt?.saleId ?? null}
        onClose={() => setCompletedReceipt(null)}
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
    minWidth: 0,
    marginRight: 8,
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
  viewToggleBtn: {
    marginLeft: 10,
    paddingLeft: 10,
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.surface.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  layoutModePill: {
    marginLeft: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#EEF2FF',
  },
  layoutModePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.brand.primaryDark,
  },
  formModeContent: {
    padding: 12,
    paddingBottom: 230,
  },
  formEntryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 10,
  },
  formEntryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  formProductTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  formProductSub: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },
  formUnitRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  formUnitChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
  },
  formUnitChipActive: {
    backgroundColor: theme.colors.brand.primary,
  },
  formUnitText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.text.secondary,
  },
  formUnitTextActive: {
    color: '#FFFFFF',
  },
  formInputsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  formFieldLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.muted,
    marginBottom: 4,
  },
  formFieldInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text.primary,
    minHeight: 42,
  },
  formAddBtn: {
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 16,
    height: 42,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  formAddBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  formSectionHeading: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.text.muted,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  formSearchResults: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  formSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  formSearchName: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  formSearchMeta: {
    fontSize: 11,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  formSearchPrice: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.brand.primary,
  },
  horizontalContent: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  horizontalColumn: {
    marginRight: 8,
    gap: 8,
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
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    borderCurve: 'continuous',
    padding: 8,
    height: 80,
    justifyContent: 'space-between',
    ...theme.hairlines.card,
    ...theme.shadows.card,
  },
  productTileHorizontal: {
    width: 138,
  },
  productTileGrid: {
    flex: 1,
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
    marginBottom: 4,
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
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  qtyBadgeText: {
    color: theme.colors.text.inverse,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  tileName: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
    marginVertical: 2,
    lineHeight: 17,
  },
  tileBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginTop: 4,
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
    flexShrink: 1,
    textAlign: 'right',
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
    maxHeight: 340,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.surface.border,
    marginBottom: 10,
    paddingBottom: 8,
  },
  cartDrawerScroll: {
    maxHeight: 330,
  },
  billFormCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    marginBottom: 10,
  },
  billMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 8,
  },
  billNoBadge: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  billMetaLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: '#94A3B8',
    letterSpacing: 0.5,
  },
  billNoValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  billDateBox: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  billDateInput: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
    padding: 0,
    fontVariant: ['tabular-nums'],
  },
  customerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  customerSelectBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  customerSelectText: {
    flex: 1,
    fontSize: 12,
    color: theme.colors.text.secondary,
  },
  customerSelectTextActive: {
    color: theme.colors.brand.accentDark,
    fontWeight: '600',
  },
  clearCustomerBtn: {
    padding: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  customerDropdown: {
    marginTop: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 8,
  },
  customerSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  customerSearchInput: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.xs,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12,
    color: theme.colors.text.primary,
  },
  newCustToggleBtn: {
    backgroundColor: theme.colors.brand.accentLight,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: theme.radii.xs,
  },
  newCustToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.brand.accentDark,
  },
  newCustForm: {
    gap: 6,
  },
  newCustInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.xs,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12,
    color: theme.colors.text.primary,
  },
  newCustSaveBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.xs,
    paddingVertical: 8,
    alignItems: 'center',
  },
  newCustSaveText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  customerListBox: {
    maxHeight: 130,
  },
  customerOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  customerOptionName: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  customerOptionPhone: {
    fontSize: 11,
    color: theme.colors.text.muted,
  },
  emptyBillHint: {
    textAlign: 'center',
    fontSize: 12,
    color: theme.colors.text.muted,
    paddingVertical: 10,
  },
  billFormTogglePill: {
    backgroundColor: theme.colors.brand.amberLight,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radii.pill,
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
    backgroundColor: '#E2E8F0',
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
  },
  chargeBtnText: {
    color: theme.colors.text.inverse,
    fontSize: 14,
    fontWeight: '600',
  },
  chargeBtnTextDisabled: {
    color: theme.colors.text.muted,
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
