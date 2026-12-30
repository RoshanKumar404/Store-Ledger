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
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { getProductPack } from '../../db/product-packs';
import { StockService } from '../../services/stock.service';
import { ProductService } from '../../services/product.service';
import { StockRequestService } from '../../services/stock-request.service';
import { runSyncCycle } from '../../services/sync.service';
import { useSessionStore } from '../../store/session.store';
import { useCan } from '../../hooks/useCan';
import type { StockRequestReason } from '@kirana/shared';
import type { ProductWithStock } from '../../db/repositories/interfaces/product.interface';

interface StockSheetModalProps {
  visible: boolean;
  product: ProductWithStock | null;
  onClose: () => void;
  onSuccess: (newStockMilli?: number) => void;
}

type SheetTab = 'STOCK_IN' | 'STOCK_COUNT';
type EntryMeasure = 'base' | 'sub' | 'pack';

export function StockSheetModal({
  visible,
  product,
  onClose,
  onSuccess,
}: StockSheetModalProps) {
  const [activeTab, setActiveTab] = useState<SheetTab>('STOCK_IN');
  const [selectedUnit, setSelectedUnit] = useState<string>('pc');
  const [entryMeasure, setEntryMeasure] = useState<EntryMeasure>('base');
  const [packSizeInput, setPackSizeInput] = useState('12');
  const [stockInQty, setStockInQty] = useState('');
  const [stockInReason, setStockInReason] = useState<'PURCHASE' | 'ADJUSTMENT'>('PURCHASE');
  const [requestDirection, setRequestDirection] = useState<'ADD' | 'REMOVE'>('ADD');
  const [requestReason, setRequestReason] = useState<StockRequestReason>('PURCHASE');
  const [requestNote, setRequestNote] = useState('');
  const [countedQty, setCountedQty] = useState('');
  const [purchasePriceRupees, setPurchasePriceRupees] = useState('');
  const [billImageUri, setBillImageUri] = useState<string | null>(null);
  const [packUnitName, setPackUnitName] = useState('pack');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const user = useSessionStore((state) => state.user);
  const canDirectStock = useCan('stock_direct');
  const isEmployee = !canDirectStock;

  useEffect(() => {
    if (visible && product) {
      setActiveTab('STOCK_IN');
      setSelectedUnit(product.unit);
      setEntryMeasure('base');
      setPackSizeInput('12');
      setStockInQty('');
      setStockInReason('PURCHASE');
      setRequestDirection('ADD');
      setRequestReason('PURCHASE');
      setRequestNote('');
      setCountedQty('');
      setPurchasePriceRupees('');
      setBillImageUri(null);
      setPackUnitName('pack');
      setErrorMessage(null);
      getDatabase()
        .then((db) => getProductPack(db, product.id))
        .then((pack) => {
          if (pack) {
            setPackUnitName(pack.pack_unit);
            setPackSizeInput(String(Number((pack.pack_qty_milli / 1000).toFixed(3))));
          }
        })
        .catch(() => {});
    }
  }, [visible, product]);

  const persistBillImage = async (sourceUri: string): Promise<string> => {
    const dir = `${FileSystem.documentDirectory}stock-bills/`;
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
    const ext = sourceUri.split('.').pop()?.split('?')[0] || 'jpg';
    const dest = `${dir}bill_${Date.now()}.${ext}`;
    await FileSystem.copyAsync({ from: sourceUri, to: dest });
    return dest;
  };

  const handlePickBillImage = () => {
    Alert.alert('Upload Purchase Bill', 'Choose image source', [
      {
        text: 'Camera',
        onPress: async () => {
          const perm = await ImagePicker.requestCameraPermissionsAsync();
          if (!perm.granted) {
            Alert.alert('Permission Required', 'Camera permission is needed to take a bill photo.');
            return;
          }
          const res = await ImagePicker.launchCameraAsync({
            mediaTypes: ['images'],
            quality: 0.75,
          });
          if (!res.canceled && res.assets[0]?.uri) {
            const saved = await persistBillImage(res.assets[0].uri).catch(() => res.assets[0]!.uri);
            setBillImageUri(saved);
          }
        },
      },
      {
        text: 'Gallery',
        onPress: async () => {
          const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (!perm.granted) {
            Alert.alert('Permission Required', 'Gallery permission is needed to pick a bill image.');
            return;
          }
          const res = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 0.75,
          });
          if (!res.canceled && res.assets[0]?.uri) {
            const saved = await persistBillImage(res.assets[0].uri).catch(() => res.assets[0]!.uri);
            setBillImageUri(saved);
          }
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const unitFactor = useMemo(() => {
    if (entryMeasure === 'sub' && (selectedUnit === 'kg' || selectedUnit === 'l')) {
      return 1; // 1 g or 1 ml = 1 milli-unit
    }
    if (entryMeasure === 'pack') {
      const packCount = parseFloat(packSizeInput);
      const validPack = !isNaN(packCount) && packCount > 0 ? packCount : 1;
      return Math.round(validPack * 1000);
    }
    return 1000;
  }, [entryMeasure, selectedUnit, packSizeInput]);

  const activeMeasureLabel = useMemo(() => {
    if (entryMeasure === 'sub') {
      return selectedUnit === 'kg' ? 'g' : selectedUnit === 'l' ? 'ml' : 'pc';
    }
    if (entryMeasure === 'pack') {
      return `${packUnitName} (×${packSizeInput || '1'} ${selectedUnit})`;
    }
    return selectedUnit;
  }, [entryMeasure, selectedUnit, packUnitName, packSizeInput]);

  const currentStockUnits = useMemo(() => {
    if (!product) return '0';
    const val = product.stock_milli / 1000;
    return val.toFixed(selectedUnit === 'pc' ? 0 : 2);
  }, [product, selectedUnit]);

  const stockInMilli = useMemo(() => {
    const parsed = parseFloat(stockInQty);
    if (isNaN(parsed) || parsed <= 0) return 0;
    return Math.round(parsed * unitFactor);
  }, [stockInQty, unitFactor]);

  const projectedStockUnits = useMemo(() => {
    if (!product) return '0';
    const currentMilli = product.stock_milli;
    const projectedMilli = currentMilli + stockInMilli;
    const val = projectedMilli / 1000;
    return val.toFixed(selectedUnit === 'pc' ? 0 : 2);
  }, [product, stockInMilli, selectedUnit]);

  const countedMilli = useMemo(() => {
    const parsed = parseFloat(countedQty);
    if (isNaN(parsed) || parsed < 0) return 0;
    return Math.round(parsed * 1000);
  }, [countedQty]);

  const countDiffUnits = useMemo(() => {
    if (!product || !countedQty) return null;
    const diff = (countedMilli - product.stock_milli) / 1000;
    const sign = diff > 0 ? '+' : '';
    return `${sign}${diff.toFixed(selectedUnit === 'pc' ? 0 : 2)}`;
  }, [product, countedQty, countedMilli, selectedUnit]);

  const handleStockInSubmit = async () => {
    if (!product) return;
    if (stockInMilli <= 0) {
      setErrorMessage('Please enter a valid stock quantity greater than 0');
      return;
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

      if (selectedUnit !== product.unit) {
        const productService = new ProductService(db);
        await productService.updateProduct(product.id, { unit: selectedUnit });
      }

      const stockService = new StockService(db);
      const result = await stockService.addStock({
        productId: product.id,
        deltaMilli: stockInMilli,
        reason: stockInReason,
        createdBy: user?.id || 'owner',
      });

      const parsedPrice = parseFloat(purchasePriceRupees.trim());
      if ((!isNaN(parsedPrice) && parsedPrice > 0) || billImageUri) {
        const purchasePaise = !isNaN(parsedPrice) && parsedPrice > 0 ? Math.round(parsedPrice * 100) : 0;
        const qtyDisplay = `${Number((stockInMilli / 1000).toFixed(selectedUnit === 'pc' ? 0 : 2))} ${selectedUnit}`;
        await db.stockPurchases.create({
          name: product.name,
          quantity: qtyDisplay,
          amount_paise: purchasePaise,
          image_uri: billImageUri,
          note: `Stock-In (${stockInReason})`,
        });
      }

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
    if (countedQty.trim() === '' || isNaN(parseFloat(countedQty)) || parseFloat(countedQty) < 0) {
      setErrorMessage('Please enter a valid physical counted quantity (0 or greater)');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const db = await getDatabase();
      if (selectedUnit !== product.unit) {
        const productService = new ProductService(db);
        await productService.updateProduct(product.id, { unit: selectedUnit });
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
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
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
            <View>
              <Text style={styles.currentStockLabel}>CURRENT DERIVED STOCK</Text>
              <Text
                style={[
                  styles.currentStockValue,
                  product.stock_milli < 0 && styles.currentStockValueNegative,
                ]}
              >
                {currentStockUnits} {product.unit}
              </Text>
            </View>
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

          <ScrollView style={styles.contentBody} keyboardShouldPersistTaps="handled">
            {activeTab === 'STOCK_IN' ? (
              /* TAB 1: STOCK-IN (PURCHASE) */
              <View style={styles.tabContent}>
                {/* Editable Unit Measure Type */}
                <Text style={styles.subLabel}>Unit Measure Type:</Text>
                <View style={styles.unitMeasureRow}>
                  {(['pc', 'kg', 'l'] as const).map((u) => {
                    const active = selectedUnit === u;
                    return (
                      <TouchableOpacity
                        key={u}
                        style={[styles.unitMeasureChip, active && styles.unitMeasureChipActive]}
                        onPress={() => {
                          setSelectedUnit(u);
                          setEntryMeasure('base');
                        }}
                      >
                        <Text
                          style={[
                            styles.unitMeasureText,
                            active && styles.unitMeasureTextActive,
                          ]}
                        >
                          {u === 'pc' ? 'Piece (pc)' : u === 'kg' ? 'Kg' : 'Litre (l)'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* Entry Measure Helper (g/ml/pack) */}
                <View style={styles.entryMeasureRow}>
                  <TouchableOpacity
                    style={[
                      styles.entryMeasureChip,
                      entryMeasure === 'base' && styles.entryMeasureChipActive,
                    ]}
                    onPress={() => setEntryMeasure('base')}
                  >
                    <Text
                      style={[
                        styles.entryMeasureText,
                        entryMeasure === 'base' && styles.entryMeasureTextActive,
                      ]}
                    >
                      In {selectedUnit}
                    </Text>
                  </TouchableOpacity>

                  {selectedUnit === 'kg' || selectedUnit === 'l' ? (
                    <TouchableOpacity
                      style={[
                        styles.entryMeasureChip,
                        entryMeasure === 'sub' && styles.entryMeasureChipActive,
                      ]}
                      onPress={() => setEntryMeasure('sub')}
                    >
                      <Text
                        style={[
                          styles.entryMeasureText,
                          entryMeasure === 'sub' && styles.entryMeasureTextActive,
                        ]}
                      >
                        {selectedUnit === 'kg' ? 'In Grams (g)' : 'In ml'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}

                  <TouchableOpacity
                    style={[
                      styles.entryMeasureChip,
                      entryMeasure === 'pack' && styles.entryMeasureChipActive,
                    ]}
                    onPress={() => setEntryMeasure('pack')}
                  >
                    <Text
                      style={[
                        styles.entryMeasureText,
                        entryMeasure === 'pack' && styles.entryMeasureTextActive,
                      ]}
                    >
                      {packUnitName !== 'pack' ? `${packUnitName} (×${packSizeInput})` : 'Pack / Box'}
                    </Text>
                  </TouchableOpacity>

                  {entryMeasure === 'pack' ? (
                    <View style={styles.packSizeBox}>
                      <Text style={styles.packSizeLabel}>1 {packUnitName} =</Text>
                      <TextInput
                        style={styles.packSizeInput}
                        value={packSizeInput}
                        onChangeText={setPackSizeInput}
                        keyboardType="decimal-pad"
                        selectTextOnFocus
                      />
                      <Text style={styles.packSizeLabel}>{selectedUnit}</Text>
                    </View>
                  ) : null}
                </View>

                <Text style={styles.inputLabel}>
                  Incoming Quantity to Add ({activeMeasureLabel}):
                </Text>

                <TextInput
                  style={styles.mainInput}
                  value={stockInQty}
                  onChangeText={setStockInQty}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  autoFocus
                />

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

                {!isEmployee ? (
                  <View style={{ marginTop: 12, gap: 10 }}>
                    <View>
                      <Text style={styles.subLabel}>Purchasing Price (₹, optional):</Text>
                      <TextInput
                        style={styles.mainInput}
                        value={purchasePriceRupees}
                        onChangeText={setPurchasePriceRupees}
                        keyboardType="decimal-pad"
                        placeholder="e.g. 500 (adds to Daily Purchase)"
                      />
                    </View>
                    <View>
                      <Text style={styles.subLabel}>Purchase Bill Image (optional):</Text>
                      {billImageUri ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          <Image
                            source={{ uri: billImageUri }}
                            style={{ width: 64, height: 64, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1' }}
                          />
                          <TouchableOpacity
                            style={[styles.quickChip, { flex: 1, alignItems: 'center', paddingVertical: 10 }]}
                            onPress={handlePickBillImage}
                          >
                            <Text style={styles.quickChipText}>Change Bill</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.clearChip, { paddingVertical: 10 }]}
                            onPress={() => setBillImageUri(null)}
                          >
                            <Text style={styles.clearChipText}>Remove</Text>
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <TouchableOpacity
                          style={[styles.quickChip, { alignItems: 'center', paddingVertical: 11 }]}
                          onPress={handlePickBillImage}
                        >
                          <Text style={styles.quickChipText}>+ Upload / Capture Bill Photo</Text>
                        </TouchableOpacity>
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

                <Text style={styles.inputLabel}>
                  Physical Counted Quantity on Shelf ({product.unit}):
                </Text>

                <TextInput
                  style={styles.mainInput}
                  value={countedQty}
                  onChangeText={setCountedQty}
                  keyboardType="decimal-pad"
                  placeholder={currentStockUnits}
                  autoFocus
                />

                {countDiffUnits !== null ? (
                  <View style={styles.diffCard}>
                    <Text style={styles.diffLabel}>Variance vs Derived Stock:</Text>
                    <Text style={styles.diffValue}>
                      {countDiffUnits} {product.unit}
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
                      Queue Physical Stock Count ({countedQty || '0'} {product.unit})
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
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
    maxHeight: '90%',
    paddingBottom: Platform.OS === 'android' ? 24 : 36,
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
    gap: 8,
    marginBottom: 8,
  },
  unitMeasureChip: {
    flex: 1,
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
