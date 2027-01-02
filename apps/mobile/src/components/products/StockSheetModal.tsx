import { useState, useEffect, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  Modal,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  ScrollView,
  Alert,
  Image,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { StockService } from '../../services/stock.service';
import { StockRequestService } from '../../services/stock-request.service';
import {
  listActiveSuppliers,
  pickAndPersistBillImage,
  recordPurchaseDetailsForStockIn,
} from '../../services/stock-purchase-analytics';
import { runSyncCycle } from '../../services/sync.service';
import { useSessionStore } from '../../store/session.store';
import { useCan } from '../../hooks/useCan';
import {
  unitsFor,
  parseOptionalQtyToMilli,
  toBaseMilli,
  isCountableUnit,
  formatMixedStock,
  type StockRequestReason,
  type SupplierPaymentMethod,
  type UnitOption,
} from '@kirana/shared';
import type { ProductWithStock } from '../../db/repositories/interfaces/product.interface';

interface StockSheetModalProps {
  visible: boolean;
  product: ProductWithStock | null;
  onClose: () => void;
  onSuccess: (newStockMilli?: number) => void;
}

type SheetTab = 'STOCK_IN' | 'STOCK_COUNT';

function parseCountQtyToMilli(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) {
    throw new Error('Enter a quantity with up to 3 decimal places');
  }
  const [wholePart, fractionPart = ''] = trimmed.split('.');
  const milli = Number(wholePart) * 1000 + Number(fractionPart.padEnd(3, '0'));
  if (!Number.isSafeInteger(milli)) {
    throw new Error('Quantity is too large');
  }
  return milli;
}

export function StockSheetModal({
  visible,
  product,
  onClose,
  onSuccess,
}: StockSheetModalProps) {
  const [activeTab, setActiveTab] = useState<SheetTab>('STOCK_IN');
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [packQty, setPackQty] = useState('');
  const [stockInQty, setStockInQty] = useState('');
  const [stockInReason, setStockInReason] = useState<'PURCHASE' | 'ADJUSTMENT'>('PURCHASE');
  const [requestDirection, setRequestDirection] = useState<'ADD' | 'REMOVE'>('ADD');
  const [requestReason, setRequestReason] = useState<StockRequestReason>('PURCHASE');
  const [requestNote, setRequestNote] = useState('');
  const [countedQty, setCountedQty] = useState('');
  const [purchasePriceRupees, setPurchasePriceRupees] = useState('');
  const [sellingPriceRupees, setSellingPriceRupees] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [paymentStatus, setPaymentStatus] = useState<'PAID' | 'CREDIT' | 'PARTIAL'>('PAID');
  const [paidAmountRupees, setPaidAmountRupees] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<SupplierPaymentMethod>('CASH');
  const [billImageUri, setBillImageUri] = useState<string | null>(null);
  const [showBillPreview, setShowBillPreview] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const user = useSessionStore((state) => state.user);
  const canDirectStock = useCan('stock_direct');
  const isEmployee = !canDirectStock;

  useEffect(() => {
    if (visible && product) {
      setActiveTab('STOCK_IN');
      const firstPack = (product.units ?? []).find((u) => !u.archivedAt && u.factorMilli > 1000);
      setSelectedUnitId(firstPack?.id ?? null);
      setPackQty('');
      setStockInQty('');
      setStockInReason('PURCHASE');
      setRequestDirection('ADD');
      setRequestReason('PURCHASE');
      setRequestNote('');
      setCountedQty('');
      setPurchasePriceRupees('');
      setSellingPriceRupees(String(Number((product.price_paise / 100).toFixed(2))));
      setSupplierName('');
      setSelectedSupplierId(null);
      setPaymentStatus('PAID');
      setPaidAmountRupees('');
      setPaymentMethod('CASH');
      setBillImageUri(null);
      setShowBillPreview(false);
      setErrorMessage(null);
      if (!isEmployee) {
        getDatabase()
          .then((db) => listActiveSuppliers(db))
          .then(setSuppliers)
          .catch(() => {});
      }
    }
  }, [visible, product, isEmployee]);

  const handleCaptureOrPickBill = async (source: 'camera' | 'gallery') => {
    const saved = await pickAndPersistBillImage(source);
    if (saved) setBillImageUri(saved);
  };

  const unitOptions = useMemo<UnitOption[]>(() => {
    if (!product) return [];
    return unitsFor({
      unit: product.unit,
      price_paise: product.price_paise,
      units: product.units,
    });
  }, [product]);

  const packUnits = useMemo<UnitOption[]>(() => {
    return unitOptions.filter((u) => u.id !== null && u.factorMilli > 1000);
  }, [unitOptions]);

  const activePackUnit = useMemo<UnitOption | null>(() => {
    if (packUnits.length === 0) return null;
    return packUnits.find((u) => u.id === selectedUnitId) ?? packUnits[0] ?? null;
  }, [packUnits, selectedUnitId]);

  const activeUnitOption = useMemo<UnitOption>(() => {
    return (
      unitOptions.find((u) => u.id === selectedUnitId) ??
      unitOptions[0] ?? {
        id: null,
        name: product?.unit ?? 'unit',
        factorMilli: 1000,
        pricePaise: product?.price_paise ?? 0,
      }
    );
  }, [unitOptions, selectedUnitId, product?.unit, product?.price_paise]);

  const currentStockUnits = useMemo(() => {
    if (!product) return '0';
    return formatMixedStock(product.stock_milli, product.unit, product.units ?? []);
  }, [product]);

  const twoBoxComputed = useMemo(() => {
    if (!product) return { totalBaseMilli: 0, packQtyMilli: 0, looseBaseMilli: 0, valid: false };
    try {
      const pMilli = activePackUnit ? parseOptionalQtyToMilli(packQty) : 0;
      const lMilli = parseOptionalQtyToMilli(stockInQty);
      const packBase =
        activePackUnit && pMilli > 0
          ? toBaseMilli(pMilli, activePackUnit.factorMilli, product.unit)
          : 0;
      if (isCountableUnit(product.unit) && lMilli % 1000 !== 0) {
        return { totalBaseMilli: 0, packQtyMilli: 0, looseBaseMilli: 0, valid: false };
      }
      const total = packBase + lMilli;
      return { totalBaseMilli: total, packQtyMilli: pMilli, looseBaseMilli: lMilli, valid: total > 0 };
    } catch {
      return { totalBaseMilli: 0, packQtyMilli: 0, looseBaseMilli: 0, valid: false };
    }
  }, [product, activePackUnit, packQty, stockInQty]);

  const stockInMilli = twoBoxComputed.totalBaseMilli;

  const entryMeta = useMemo(() => {
    if (!product || !twoBoxComputed.valid) return null;
    if (activePackUnit && twoBoxComputed.packQtyMilli > 0 && twoBoxComputed.looseBaseMilli === 0) {
      return {
        unitId: activePackUnit.id,
        unitName: activePackUnit.name,
        factorMilli: activePackUnit.factorMilli,
        qtyMilli: twoBoxComputed.packQtyMilli,
      };
    }
    return {
      unitId: null,
      unitName: product.unit,
      factorMilli: 1000,
      qtyMilli: twoBoxComputed.totalBaseMilli,
    };
  }, [product, twoBoxComputed, activePackUnit]);

  const projectedStockUnits = useMemo(() => {
    if (!product) return '0';
    const currentMilli = product.stock_milli;
    const projectedMilli = currentMilli + stockInMilli;
    const val = projectedMilli / 1000;
    return val.toFixed(product.unit === 'pc' ? 0 : 2);
  }, [product, stockInMilli]);

  const countedMilli = useMemo(() => {
    if (!countedQty.trim()) return null;
    try {
      const baseMilli = toBaseMilli(parseCountQtyToMilli(countedQty), activeUnitOption.factorMilli);
      if (['pc', 'pkt', 'box', 'bottle'].includes(product?.unit ?? '') && baseMilli % 1000 !== 0) {
        return null;
      }
      return baseMilli;
    } catch {
      return null;
    }
  }, [countedQty, activeUnitOption.factorMilli, product?.unit]);

  const countDiffUnits = useMemo(() => {
    if (!product || countedMilli === null) return null;
    const diff = countedMilli - product.stock_milli;
    const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
    return `${sign}${formatMixedStock(Math.abs(diff), product.unit, product.units ?? [])}`;
  }, [product, countedMilli]);

  const handleStockInSubmit = async () => {
    if (!product) return;
    if (stockInMilli <= 0) {
      setErrorMessage('Please enter a valid stock quantity greater than 0');
      return;
    }
    if (
      ['pc', 'pkt', 'box', 'bottle'].includes(product.unit) &&
      stockInMilli % 1000 !== 0
    ) {
      setErrorMessage(`Stock must be a whole ${product.unit} quantity`);
      return;
    }
    const purchasePriceText = purchasePriceRupees.trim();
    if (
      !isEmployee &&
      stockInReason === 'PURCHASE' &&
      purchasePriceText &&
      !/^\d+(\.\d{1,2})?$/.test(purchasePriceText)
    ) {
      setErrorMessage('Enter the total purchase amount in rupees (up to 2 decimal places)');
      return;
    }
    const parsedPurchasePrice = purchasePriceText ? Number(purchasePriceText) : 0;
    const purchaseTotalPaise =
      !isEmployee && stockInReason === 'PURCHASE' && parsedPurchasePrice > 0
        ? Math.round(parsedPurchasePrice * 100)
        : undefined;
    const sellingPriceText = sellingPriceRupees.trim();
    if (
      !isEmployee &&
      stockInReason === 'PURCHASE' &&
      sellingPriceText &&
      (!/^\d+(\.\d{1,2})?$/.test(sellingPriceText) || Number(sellingPriceText) <= 0)
    ) {
      setErrorMessage('Enter a valid selling price in rupees (greater than 0)');
      return;
    }
    const newSellingPricePaise =
      !isEmployee && stockInReason === 'PURCHASE' && sellingPriceText
        ? Math.round(Number(sellingPriceText) * 100)
        : undefined;
    let paidAmountPaise: number | undefined = purchaseTotalPaise;
    if (!isEmployee && stockInReason === 'PURCHASE' && purchaseTotalPaise !== undefined) {
      if (paymentStatus === 'CREDIT') {
        paidAmountPaise = 0;
      } else if (paymentStatus === 'PARTIAL') {
        const pt = paidAmountRupees.trim();
        if (!pt || !/^\d+(\.\d{1,2})?$/.test(pt)) {
          setErrorMessage('Enter a valid paid amount in rupees (up to 2 decimal places)');
          return;
        }
        paidAmountPaise = Math.round(Number(pt) * 100);
        if (paidAmountPaise > purchaseTotalPaise) {
          setErrorMessage('Paid amount cannot exceed total cost price');
          return;
        }
      }
    }
    if (isEmployee && requestDirection === 'REMOVE' && stockInMilli > product.stock_milli) {
      const avail = Number((product.stock_milli / 1000).toFixed(3)).toString();
      setErrorMessage(`Cannot remove more than available stock (${avail} ${product.unit}). Stock cannot be negative.`);
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const db = await getDatabase();

      if (isEmployee) {
        const requestService = new StockRequestService(db);
        const signedDelta = requestDirection === 'REMOVE' ? -stockInMilli : stockInMilli;
        await requestService.submitRequest({
          productId: product.id,
          productName: product.name,
          productUnit: product.unit,
          requestedBy: user?.id || 'employee',
          requestedByName: user?.name || user?.email || 'Staff',
          deltaMilli: signedDelta,
          reason: requestReason,
          note: requestNote.trim() || null,
          entryUnitId: entryMeta?.unitId ?? null,
          entryUnitName: entryMeta?.unitName ?? product.unit,
          entryFactorMilli: entryMeta?.factorMilli ?? 1000,
          entryQtyMilli: entryMeta?.qtyMilli ?? stockInMilli,
        });
        runSyncCycle().catch(() => {});
        Alert.alert(
          'Request Sent',
          `Your stock request for ${product.name} has been sent to the Owner for approval.`,
        );
        onSuccess();
        onClose();
        return;
      }

      const stockService = new StockService(db);
      const result = await stockService.addStock({
        productId: product.id,
        deltaMilli: stockInMilli,
        reason: stockInReason,
        purchaseTotalPaise,
        createdBy: user?.id || 'owner',
        entry: entryMeta ?? {
          unitId: null,
          unitName: product.unit,
          factorMilli: 1000,
          qtyMilli: stockInMilli,
        },
      });

      const qtyDisplay =
        activePackUnit && twoBoxComputed.packQtyMilli > 0 && twoBoxComputed.looseBaseMilli > 0
          ? `${Number((twoBoxComputed.packQtyMilli / 1000).toFixed(3))} ${activePackUnit.name} + ${Number((twoBoxComputed.looseBaseMilli / 1000).toFixed(3))} ${product.unit}`
          : `${Number(((entryMeta?.qtyMilli ?? stockInMilli) / 1000).toFixed(3))} ${entryMeta?.unitName ?? product.unit}`;

      await recordPurchaseDetailsForStockIn(db, {
        productId: product.id,
        productName: product.name,
        baseQtyMilli: stockInMilli,
        qtyDisplay,
        purchaseTotalPaise,
        supplierId: selectedSupplierId,
        supplierName,
        billImageUri,
        newSellingPricePaise,
        currentSellingPricePaise: product.price_paise,
        paidAmountPaise,
        paymentMethod,
        notePrefix: `Stock-In (${stockInReason})`,
      });

      runSyncCycle().catch(() => {});

      onSuccess(result.newStockMilli);
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to record stock-in');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStockCountSubmit = async () => {
    if (!product) return;
    if (countedMilli === null) {
      setErrorMessage('Enter a valid count with up to 3 decimal places');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const db = await getDatabase();
      if (isEmployee) {
        const deltaMilli = countedMilli - product.stock_milli;
        if (deltaMilli === 0) {
          Alert.alert('No Change', 'Counted stock matches current stock.');
          onClose();
          return;
        }
        const requestService = new StockRequestService(db);
        await requestService.submitRequest({
          productId: product.id,
          productName: product.name,
          productUnit: product.unit,
          requestedBy: user?.id || 'employee',
          requestedByName: user?.name || user?.email || 'Staff',
          deltaMilli,
          reason: 'COUNT',
          note: `Physical count: ${Number((countedMilli / 1000).toFixed(2))} ${product.unit}`,
        });
        runSyncCycle().catch(() => {});
        Alert.alert(
          'Count Request Sent',
          `Your stock count for ${product.name} has been sent to the Owner for approval.`,
        );
        onSuccess();
        onClose();
        return;
      }

      const stockService = new StockService(db);

      await stockService.recordStockCount({
        productId: product.id,
        countedMilli,
      });

      onSuccess();
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to record stock count');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleQuickAdd = (deltaUnits: number) => {
    const currentVal = parseFloat(stockInQty) || 0;
    setStockInQty((currentVal + deltaUnits).toString());
  };

  if (!product) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.sheetContainer}>
          {/* Header Bar */}
          <View style={styles.headerBar}>
            <View>
              <Text style={styles.sheetTitle}>Manage Inventory Stock</Text>
              <Text style={styles.productSubtitle} numberOfLines={1}>
                {product.name} ({product.unit.toUpperCase()})
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>

          {/* Current Stock Banner */}
          <View
            style={[
              styles.currentStockCard,
              product.stock_milli < 0 && styles.currentStockCardNegative,
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.currentStockLabel}>IN STOCK NOW</Text>
              <Text
                style={[
                  styles.currentStockValue,
                  product.stock_milli < 0 && styles.currentStockValueNegative,
                ]}
              >
                {currentStockUnits} ({Number((product.stock_milli / 1000).toFixed(3))} {product.unit})
              </Text>
            </View>
            {activePackUnit ? (
              <View
                style={{
                  backgroundColor: '#DCFCE7',
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 999,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: '#166534' }}>
                  1 {activePackUnit.name} = {Number((activePackUnit.factorMilli / 1000).toFixed(3))} {product.unit}
                </Text>
              </View>
            ) : null}
            {product.stock_milli < 0 ? (
              <View style={styles.negativeWarningBadge}>
                <Text style={styles.negativeWarningText}>Negative Stock</Text>
                <Text style={styles.negativeWarningSub}>Sold before stock-in recorded</Text>
              </View>
            ) : null}
          </View>

          {/* Tab Selector (Owner gets direct Stock-In + Physical Count; Staff submits Approval Requests) */}
          {isEmployee ? (
            <View style={styles.staffBanner}>
              <Text style={styles.staffBannerText}>
                Staff Mode: Stock updates require Owner approval before changing live inventory.
              </Text>
            </View>
          ) : (
            <View style={styles.tabBar}>
              <TouchableOpacity
                style={[styles.tabBtn, activeTab === 'STOCK_IN' && styles.tabBtnActive]}
                onPress={() => {
                  setActiveTab('STOCK_IN');
                  setErrorMessage(null);
                }}
              >
                <Text style={[styles.tabText, activeTab === 'STOCK_IN' && styles.tabTextActive]}>
                  Stock-In (Purchase)
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tabBtn, activeTab === 'STOCK_COUNT' && styles.tabBtnActive]}
                onPress={() => {
                  setActiveTab('STOCK_COUNT');
                  setErrorMessage(null);
                }}
              >
                <Text style={[styles.tabText, activeTab === 'STOCK_COUNT' && styles.tabTextActive]}>
                  Physical Count (Audit)
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Error Banner */}
          {errorMessage ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <ScrollView
            style={styles.contentBody}
            contentContainerStyle={{ paddingBottom: 64 }}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {activeTab === 'STOCK_IN' ? (
              /* TAB 1: STOCK-IN (PURCHASE) */
              <View style={styles.tabContent}>
                {/* Pack Selector when multiple packs exist */}
                {packUnits.length > 1 ? (
                  <>
                    <Text style={styles.subLabel}>Pack Unit:</Text>
                    <View style={styles.unitMeasureRow}>
                      {packUnits.map((u) => {
                        const active = u.id === activePackUnit?.id;
                        return (
                          <TouchableOpacity
                            key={u.id ?? u.name}
                            style={[styles.unitMeasureChip, active && styles.unitMeasureChipActive]}
                            onPress={() => setSelectedUnitId(u.id)}
                          >
                            <Text
                              style={[
                                styles.unitMeasureText,
                                active && styles.unitMeasureTextActive,
                              ]}
                            >
                              1 {u.name} = {Number((u.factorMilli / 1000).toFixed(3))} {product.unit}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                ) : null}

                <Text style={styles.inputLabel}>
                  {activePackUnit ? 'Quantity and sub quantity' : `Quantity (${product.unit})`}
                </Text>

                {activePackUnit ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <TextInput
                        style={[styles.mainInput, { flex: 1 }]}
                        value={packQty}
                        onChangeText={setPackQty}
                        keyboardType="decimal-pad"
                        placeholder="0"
                      />
                      <Text style={{ fontSize: 13, fontWeight: '700', color: theme.colors.text.secondary }}>
                        {activePackUnit.name}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 18, fontWeight: '700', color: theme.colors.text.primary }}>+</Text>
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <TextInput
                        style={[styles.mainInput, { flex: 1 }]}
                        value={stockInQty}
                        onChangeText={setStockInQty}
                        keyboardType={isCountableUnit(product.unit) ? 'number-pad' : 'decimal-pad'}
                        placeholder="0"
                      />
                      <Text style={{ fontSize: 13, fontWeight: '700', color: theme.colors.text.secondary }}>
                        {product.unit}
                      </Text>
                    </View>
                  </View>
                ) : (
                  <TextInput
                    style={styles.mainInput}
                    value={stockInQty}
                    onChangeText={setStockInQty}
                    keyboardType={isCountableUnit(product.unit) ? 'number-pad' : 'decimal-pad'}
                    placeholder="0"
                    autoFocus
                  />
                )}

                {stockInMilli > 0 ? (
                  <View
                    style={{
                      backgroundColor: '#FEF9C3',
                      borderRadius: 10,
                      padding: 10,
                      marginTop: 10,
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '700', color: theme.colors.text.primary }}>
                      Total entered: {Number((stockInMilli / 1000).toFixed(3))} {product.unit}
                    </Text>
                    {(() => {
                      const signed =
                        isEmployee && requestDirection === 'REMOVE' ? -stockInMilli : stockInMilli;
                      const afterMilli = product.stock_milli + signed;
                      return (
                        <Text style={{ fontSize: 13, fontWeight: '600', color: theme.colors.text.secondary, marginTop: 2 }}>
                          New stock after: {Number((afterMilli / 1000).toFixed(3))} {product.unit} ={' '}
                          {formatMixedStock(afterMilli, product.unit, product.units ?? [])}
                        </Text>
                      );
                    })()}
                  </View>
                ) : null}

                {/* Quick Add Chips */}
                <View style={styles.quickChipsRow}>
                  {[1, 5, 10, 25, 50].map((num) => (
                    <TouchableOpacity
                      key={num}
                      style={styles.quickChip}
                      onPress={() => handleQuickAdd(num)}
                    >
                      <Text style={styles.quickChipText}>+{num}</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity
                    style={styles.clearChip}
                    onPress={() => setStockInQty('')}
                  >
                    <Text style={styles.clearChipText}>Clear</Text>
                  </TouchableOpacity>
                </View>

                {!isEmployee && stockInReason === 'PURCHASE' ? (
                  <View style={{ marginTop: 12, gap: 12 }}>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.subLabel}>Total Cost Price (₹)</Text>
                        <TextInput
                          style={styles.mainInput}
                          value={purchasePriceRupees}
                          onChangeText={setPurchasePriceRupees}
                          keyboardType="decimal-pad"
                          placeholder="e.g. 1850"
                        />
                        {purchasePriceRupees.trim() && stockInMilli > 0 && /^\d+(\.\d{1,2})?$/.test(purchasePriceRupees.trim()) ? (
                          <Text style={{ fontSize: 11, color: theme.colors.text.secondary, marginTop: 3 }}>
                            = ₹{((Number(purchasePriceRupees) * 1000) / stockInMilli).toFixed(2)} / {product.unit}
                          </Text>
                        ) : null}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.subLabel}>Selling Price (₹/{product.unit})</Text>
                        <TextInput
                          style={styles.mainInput}
                          value={sellingPriceRupees}
                          onChangeText={setSellingPriceRupees}
                          keyboardType="decimal-pad"
                          placeholder="Selling price"
                        />
                      </View>
                    </View>

                    <View>
                      <Text style={styles.subLabel}>From Seller / Supplier (optional)</Text>
                      <TextInput
                        style={styles.noteInput}
                        value={supplierName}
                        onChangeText={(txt) => {
                          setSupplierName(txt);
                          setSelectedSupplierId(null);
                        }}
                        placeholder="Search or type seller / supplier name"
                        placeholderTextColor={theme.colors.text.muted}
                      />
                      {suppliers.length > 0 ? (
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={{ gap: 6, paddingTop: 6 }}
                        >
                          {suppliers
                            .filter(
                              (sup) =>
                                !supplierName.trim() ||
                                sup.name.toLowerCase().includes(supplierName.trim().toLowerCase()),
                            )
                            .map((sup) => {
                              const active = selectedSupplierId === sup.id;
                              return (
                                <TouchableOpacity
                                  key={sup.id}
                                  style={[
                                    styles.unitMeasureChip,
                                    active && styles.unitMeasureChipActive,
                                  ]}
                                  onPress={() => {
                                    if (active) {
                                      setSelectedSupplierId(null);
                                      setSupplierName('');
                                    } else {
                                      setSelectedSupplierId(sup.id);
                                      setSupplierName(sup.name);
                                    }
                                  }}
                                >
                                  <Text
                                    style={[
                                      styles.unitMeasureText,
                                      active && styles.unitMeasureTextActive,
                                    ]}
                                  >
                                    {sup.name}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                        </ScrollView>
                      ) : null}
                    </View>

                    {purchasePriceRupees.trim() && Number(purchasePriceRupees) > 0 ? (
                      <View>
                        <Text style={styles.subLabel}>Supplier Payment</Text>
                        <View style={styles.reasonRow}>
                          {(['PAID', 'CREDIT', 'PARTIAL'] as const).map((st) => (
                            <TouchableOpacity
                              key={st}
                              style={[
                                styles.reasonOption,
                                paymentStatus === st && styles.reasonOptionActive,
                              ]}
                              onPress={() => setPaymentStatus(st)}
                            >
                              <Text
                                style={[
                                  styles.reasonText,
                                  paymentStatus === st && styles.reasonTextActive,
                                ]}
                              >
                                {st === 'PAID' ? 'Paid' : st === 'CREDIT' ? 'Credit' : 'Partial'}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                        {paymentStatus === 'PARTIAL' ? (
                          <TextInput
                            style={[styles.noteInput, { marginTop: 8 }]}
                            value={paidAmountRupees}
                            onChangeText={setPaidAmountRupees}
                            keyboardType="decimal-pad"
                            placeholder="Paid now (₹)"
                            placeholderTextColor={theme.colors.text.muted}
                          />
                        ) : null}
                        {paymentStatus !== 'CREDIT' ? (
                          <View style={[styles.reasonRow, { marginTop: 8 }]}>
                            {(['CASH', 'UPI', 'BANK'] as const).map((m) => (
                              <TouchableOpacity
                                key={m}
                                style={[
                                  styles.reasonOption,
                                  paymentMethod === m && styles.reasonOptionActive,
                                ]}
                                onPress={() => setPaymentMethod(m)}
                              >
                                <Text
                                  style={[
                                    styles.reasonText,
                                    paymentMethod === m && styles.reasonTextActive,
                                  ]}
                                >
                                  {m}
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                        ) : null}
                      </View>
                    ) : null}

                    <View
                      style={{
                        backgroundColor: '#F8FAFC',
                        borderWidth: 1,
                        borderColor: '#E2E8F0',
                        borderRadius: 12,
                        padding: 12,
                        gap: 8,
                      }}
                    >
                      <Text style={[styles.subLabel, { marginTop: 0 }]}>Purchase Bill Image (optional)</Text>
                      {billImageUri ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          <TouchableOpacity onPress={() => setShowBillPreview(true)}>
                            <Image
                              source={{ uri: billImageUri }}
                              style={{ width: 64, height: 64, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1' }}
                            />
                          </TouchableOpacity>
                          <View style={{ flex: 1, gap: 6 }}>
                            <Text style={{ fontSize: 12, fontWeight: '600', color: '#166534' }}>
                              Bill photo attached (tap to view)
                            </Text>
                            <View style={{ flexDirection: 'row', gap: 8 }}>
                              <TouchableOpacity
                                style={[styles.quickChip, { flex: 1, alignItems: 'center', paddingVertical: 8 }]}
                                onPress={() => handleCaptureOrPickBill('camera')}
                              >
                                <Text style={styles.quickChipText}>Retake</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.clearChip, { paddingVertical: 8 }]}
                                onPress={() => setBillImageUri(null)}
                              >
                                <Text style={styles.clearChipText}>Remove</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        </View>
                      ) : (
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          <TouchableOpacity
                            style={[styles.quickChip, { flex: 1, alignItems: 'center', paddingVertical: 11 }]}
                            onPress={() => handleCaptureOrPickBill('camera')}
                          >
                            <Text style={styles.quickChipText}>Camera</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.quickChip, { flex: 1, alignItems: 'center', paddingVertical: 11 }]}
                            onPress={() => handleCaptureOrPickBill('gallery')}
                          >
                            <Text style={styles.quickChipText}>Upload from Gallery</Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  </View>
                ) : null}

                {/* Reason Selection */}
                {isEmployee ? (
                  <>
                    <Text style={styles.subLabel}>Request Type:</Text>
                    <View style={styles.reasonRow}>
                      <TouchableOpacity
                        style={[
                          styles.reasonOption,
                          requestDirection === 'ADD' && styles.reasonOptionActive,
                        ]}
                        onPress={() => {
                          setRequestDirection('ADD');
                          setRequestReason('PURCHASE');
                        }}
                      >
                        <Text
                          style={[
                            styles.reasonText,
                            requestDirection === 'ADD' && styles.reasonTextActive,
                          ]}
                        >
                          + Add Stock
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.reasonOption,
                          requestDirection === 'REMOVE' && styles.reasonOptionActive,
                        ]}
                        onPress={() => {
                          setRequestDirection('REMOVE');
                          setRequestReason('DAMAGE');
                        }}
                      >
                        <Text
                          style={[
                            styles.reasonText,
                            requestDirection === 'REMOVE' && styles.reasonTextActive,
                          ]}
                        >
                          - Remove / Damage
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <Text style={styles.subLabel}>Reason:</Text>
                    <View style={styles.reasonRow}>
                      {(requestDirection === 'ADD'
                        ? (['PURCHASE', 'RETURN', 'ADJUSTMENT'] as StockRequestReason[])
                        : (['DAMAGE', 'ADJUSTMENT'] as StockRequestReason[])
                      ).map((r) => (
                        <TouchableOpacity
                          key={r}
                          style={[
                            styles.reasonOption,
                            requestReason === r && styles.reasonOptionActive,
                          ]}
                          onPress={() => setRequestReason(r)}
                        >
                          <Text
                            style={[
                              styles.reasonText,
                              requestReason === r && styles.reasonTextActive,
                            ]}
                          >
                            {r}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>

                    <Text style={styles.subLabel}>Note for Owner (optional):</Text>
                    <TextInput
                      style={styles.noteInput}
                      placeholder="e.g. Unloaded 20 cartons from truck"
                      placeholderTextColor={theme.colors.text.muted}
                      value={requestNote}
                      onChangeText={setRequestNote}
                      maxLength={200}
                    />
                  </>
                ) : (
                  <>
                    <Text style={styles.subLabel}>Entry Reason:</Text>
                    <View style={styles.reasonRow}>
                      <TouchableOpacity
                        style={[
                          styles.reasonOption,
                          stockInReason === 'PURCHASE' && styles.reasonOptionActive,
                        ]}
                        onPress={() => setStockInReason('PURCHASE')}
                      >
                        <Text
                          style={[
                            styles.reasonText,
                            stockInReason === 'PURCHASE' && styles.reasonTextActive,
                          ]}
                        >
                          Purchase (Stock-In)
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.reasonOption,
                          stockInReason === 'ADJUSTMENT' && styles.reasonOptionActive,
                        ]}
                        onPress={() => setStockInReason('ADJUSTMENT')}
                      >
                        <Text
                          style={[
                            styles.reasonText,
                            stockInReason === 'ADJUSTMENT' && styles.reasonTextActive,
                          ]}
                        >
                          Inventory Adjustment
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </>
                )}

                {/* Projected Result Preview Card */}
                {stockInMilli > 0 ? (
                  <View style={styles.previewCard}>
                    <Text style={styles.previewLabel}>PROJECTED NEW STOCK</Text>
                    <Text style={styles.previewValue}>
                      {projectedStockUnits} {product.unit}
                    </Text>
                    <Text style={styles.previewFormula}>
                      {currentStockUnits} + {(stockInMilli / 1000).toFixed(2)} = {projectedStockUnits}
                    </Text>
                  </View>
                ) : null}

                <TouchableOpacity
                  style={[styles.primaryBtn, stockInMilli <= 0 && styles.primaryBtnDisabled]}
                  onPress={handleStockInSubmit}
                  disabled={isSubmitting || stockInMilli <= 0}
                  activeOpacity={0.85}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryBtnText}>
                      {isEmployee
                        ? `Send Stock Request (${requestDirection === 'REMOVE' ? '-' : '+'}${(stockInMilli / 1000).toFixed(product.unit === 'pc' ? 0 : 2)} ${product.unit})`
                        : `Confirm Stock-In (+${(stockInMilli / 1000).toFixed(product.unit === 'pc' ? 0 : 2)} ${product.unit})`}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            ) : (
              /* TAB 2: PHYSICAL STOCK COUNT AUDIT */
              <View style={styles.tabContent}>
                <View style={styles.auditNoticeCard}>
                  <Text style={styles.auditNoticeTitle}>Physical Inventory Count</Text>
                  <Text style={styles.auditNoticeBody}>
                    Enter the exact physical quantity counted on your shelf. A synchronization operation will be queued. The server will reconcile the variance automatically.
                  </Text>
                </View>

                {unitOptions.length > 1 ? (
                  <>
                    <Text style={styles.subLabel}>Count unit:</Text>
                    <View style={styles.unitMeasureRow}>
                      {unitOptions.map((u) => {
                        const active = u.id === activeUnitOption.id;
                        return (
                          <TouchableOpacity
                            key={u.id ?? 'base'}
                            style={[styles.unitMeasureChip, active && styles.unitMeasureChipActive]}
                            onPress={() => setSelectedUnitId(u.id)}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                          >
                            <Text style={[styles.unitMeasureText, active && styles.unitMeasureTextActive]}>
                              {u.id
                                ? `1 ${u.name} = ${Number((u.factorMilli / 1000).toFixed(3))} ${product.unit}`
                                : `${u.name} (base)`}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                ) : null}

                <Text style={styles.inputLabel}>
                  Physical count ({activeUnitOption.name}):
                </Text>

                <TextInput
                  style={styles.mainInput}
                  value={countedQty}
                  onChangeText={setCountedQty}
                  keyboardType="decimal-pad"
                  placeholder={Number(
                    (product.stock_milli / activeUnitOption.factorMilli).toFixed(3),
                  ).toString()}
                  autoFocus
                />

                {countDiffUnits !== null ? (
                  <View style={styles.diffCard}>
                    <Text style={styles.diffLabel}>Variance vs Derived Stock:</Text>
                    <Text style={styles.diffValue}>
                      {countDiffUnits}
                    </Text>
                  </View>
                ) : null}

                <TouchableOpacity
                  style={[
                    styles.primaryBtn,
                    (countedQty.trim() === '' || isSubmitting) && styles.primaryBtnDisabled,
                  ]}
                  onPress={handleStockCountSubmit}
                  disabled={isSubmitting || countedQty.trim() === ''}
                  activeOpacity={0.85}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryBtnText}>
                      Queue Physical Stock Count ({countedQty || '0'} {activeUnitOption.name})
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
      <Modal
        visible={showBillPreview && !!billImageUri}
        transparent
        animationType="fade"
        onRequestClose={() => setShowBillPreview(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.9)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 16,
          }}
        >
          {billImageUri ? (
            <Image
              source={{ uri: billImageUri }}
              style={{ width: '100%', height: '75%', resizeMode: 'contain' }}
            />
          ) : null}
          <TouchableOpacity
            style={{
              marginTop: 16,
              backgroundColor: '#FFFFFF',
              paddingHorizontal: 24,
              paddingVertical: 10,
              borderRadius: 10,
            }}
            onPress={() => setShowBillPreview(false)}
          >
            <Text style={{ fontWeight: '700', color: theme.colors.text.primary }}>Close Preview</Text>
          </TouchableOpacity>
        </View>
      </Modal>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: theme.radii.lg,
    borderTopRightRadius: theme.radii.lg,
    maxHeight: '92%',
    flexShrink: 1,
    paddingBottom: Platform.OS === 'android' ? 16 : 36,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  sheetTitle: {
    fontFamily: theme.typography.fontFamily.bold,
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  productSubtitle: {
    fontSize: 13,
    color: theme.colors.brand.primary,
    fontWeight: '600',
    marginTop: 2,
  },
  closeBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  currentStockCard: {
    marginHorizontal: 20,
    marginTop: 14,
    padding: 14,
    borderRadius: theme.radii.md,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  currentStockCardNegative: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  currentStockLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: theme.colors.text.secondary,
    letterSpacing: 0.5,
  },
  currentStockValue: {
    fontSize: 22,
    fontWeight: '800',
    color: theme.colors.text.primary,
    marginTop: 2,
  },
  currentStockValueNegative: {
    color: '#DC2626',
  },
  negativeWarningBadge: {
    backgroundColor: '#FEE2E2',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#F87171',
    alignItems: 'flex-end',
  },
  negativeWarningText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#991B1B',
  },
  negativeWarningSub: {
    fontSize: 9,
    color: '#B91C1C',
    marginTop: 1,
  },
  tabBar: {
    flexDirection: 'row',
    marginHorizontal: 20,
    marginTop: 14,
    backgroundColor: '#F1F5F9',
    borderRadius: theme.radii.pill,
    padding: 3,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    alignItems: 'center',
    borderRadius: theme.radii.pill,
  },
  tabBtnActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  tabText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  tabTextActive: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
  },
  errorBanner: {
    marginHorizontal: 20,
    marginTop: 10,
    backgroundColor: '#FEF2F2',
    padding: 10,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  errorText: {
    fontSize: 12,
    color: '#DC2626',
    fontWeight: '600',
  },
  contentBody: {
    flexShrink: 1,
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  tabContent: {
    paddingBottom: 24,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  mainInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 22,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  quickChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    marginBottom: 16,
  },
  quickChip: {
    backgroundColor: '#EFE9DF',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.brand.primary,
  },
  clearChip: {
    backgroundColor: '#F1F5F9',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  clearChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  subLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
    marginBottom: 6,
  },
  reasonRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
  },
  reasonOption: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: theme.radii.sm,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  reasonOptionActive: {
    backgroundColor: '#EFE9DF',
    borderColor: theme.colors.brand.primary,
  },
  reasonText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  reasonTextActive: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
  },
  previewCard: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: theme.radii.md,
    padding: 12,
    marginBottom: 16,
    alignItems: 'center',
  },
  previewLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#166534',
    letterSpacing: 0.5,
  },
  previewValue: {
    fontSize: 20,
    fontWeight: '800',
    color: '#C2410C',
    marginTop: 2,
  },
  previewFormula: {
    fontSize: 11,
    color: '#166534',
    marginTop: 2,
  },
  auditNoticeCard: {
    backgroundColor: '#FFEDD5',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: theme.radii.md,
    padding: 12,
    marginBottom: 16,
  },
  auditNoticeTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#9A3412',
    marginBottom: 4,
  },
  auditNoticeBody: {
    fontSize: 11,
    color: '#1E3A8A',
    lineHeight: 16,
  },
  diffCard: {
    marginTop: 12,
    marginBottom: 16,
    padding: 12,
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  diffLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  diffValue: {
    fontSize: 14,
    fontWeight: '800',
    color: theme.colors.brand.primary,
  },
  primaryBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  primaryBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  staffBanner: {
    backgroundColor: '#FEF3C7',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  staffBannerText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#92400E',
    lineHeight: 17,
  },
  noteInput: {
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: theme.colors.text.primary,
    backgroundColor: theme.colors.surface.input,
    marginBottom: 12,
  },
  unitMeasureRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  unitMeasureChip: {
    flexGrow: 1,
    flexBasis: '45%',
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
  },
  unitMeasureChipActive: {
    backgroundColor: theme.colors.brand.primary,
    borderColor: theme.colors.brand.primary,
  },
  unitMeasureText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  unitMeasureTextActive: {
    color: '#FFFFFF',
  },
  entryMeasureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  entryMeasureChip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  entryMeasureChipActive: {
    backgroundColor: theme.colors.brand.accentLight,
    borderColor: theme.colors.brand.accent,
  },
  entryMeasureText: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.text.secondary,
  },
  entryMeasureTextActive: {
    color: theme.colors.brand.accentDark,
    fontWeight: '700',
  },
  packSizeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  packSizeLabel: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    fontWeight: '500',
  },
  packSizeInput: {
    minWidth: 38,
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.primary,
    paddingVertical: 2,
    paddingHorizontal: 4,
    backgroundColor: '#FFFFFF',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
});
