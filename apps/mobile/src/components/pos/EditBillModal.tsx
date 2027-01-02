import { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Alert,
  StyleSheet,
  SafeAreaView,
  Platform,
  StatusBar,
} from 'react-native';
import {
  calculateLineTotal,
  calculateSaleTotal,
  formatMoney,
  toBaseMilli,
} from '@kirana/shared';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { useSessionStore } from '../../store/session.store';
import { useCan } from '../../hooks/useCan';
import { runSyncCycle } from '../../services/sync.service';
import type { ProductWithStock } from '../../db/repositories/interfaces/product.interface';
import type { CustomerWithBalance } from '../../db/repositories/interfaces/customer.interface';

interface EditBillModalProps {
  visible: boolean;
  saleId: string | null;
  onClose: () => void;
  onSaved: (newBillNo: string) => void;
}

interface EditableItem {
  key: string;
  productId: string;
  name: string;
  unit: string;
  baseUnit: string;
  unitId: string | null;
  unitFactorMilli: number;
  qtyText: string;
  priceText: string;
}

function parseMilli(text: string): number {
  const num = Number(text);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 1000);
}

function parsePaise(text: string): number {
  const num = Number(text);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export function EditBillModal({ visible, saleId, onClose, onSaved }: EditBillModalProps) {
  const user = useSessionStore((state) => state.user);
  const canEditPrice = useCan('verify_sales');

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [billNo, setBillNo] = useState('');
  const [originalTotalPaise, setOriginalTotalPaise] = useState(0);
  const [payment, setPayment] = useState<'CASH' | 'UPI' | 'CREDIT'>('CASH');
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [items, setItems] = useState<EditableItem[]>([]);

  const [products, setProducts] = useState<ProductWithStock[]>([]);
  const [customers, setCustomers] = useState<CustomerWithBalance[]>([]);
  const [showProductPicker, setShowProductPicker] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');

  useEffect(() => {
    if (!visible || !saleId) return;
    let active = true;
    setLoading(true);
    setShowProductPicker(false);
    setShowCustomerPicker(false);
    setProductSearch('');
    setCustomerSearch('');

    (async () => {
      try {
        const db = await getDatabase();
        const [saleData, allProducts, allCustomers] = await Promise.all([
          db.sales.findById(saleId),
          db.products.findAllWithStock(),
          db.customers.findAllWithBalance(),
        ]);

        if (!active || !saleData) {
          if (active) setLoading(false);
          return;
        }

        const productMap = new Map(allProducts.map((p) => [p.id, p]));
        setProducts(allProducts);
        setCustomers(allCustomers);
        setBillNo(saleData.bill_no || `#${saleData.id.slice(0, 8).toUpperCase()}`);
        setOriginalTotalPaise(saleData.total_paise);
        setPayment(saleData.payment);
        setCustomerId(saleData.customer_id);
        setItems(
          saleData.items.map((item, idx) => {
            const prod = productMap.get(item.product_id);
            return {
              key: `${item.id}_${idx}`,
              productId: item.product_id,
              name: prod?.name || 'Item',
              unit: item.unit_name || prod?.unit || 'pcs',
              baseUnit: prod?.unit || 'pcs',
              unitId: item.unit_id ?? null,
              unitFactorMilli: item.unit_factor_milli ?? 1000,
              qtyText: String(Number((item.qty_milli / 1000).toFixed(3))),
              priceText: String(Number((item.unit_price_paise / 100).toFixed(2))),
            };
          }),
        );
      } catch (err: any) {
        if (active) {
          Alert.alert('Error', err?.message || 'Unable to load bill for editing.');
          onClose();
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [visible, saleId, onClose]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) ?? null,
    [customers, customerId],
  );

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 25);
    return products.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 25);
  }, [products, productSearch]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers.slice(0, 25);
    return customers
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.phone && c.phone.includes(q)) ||
          (c.customer_no && c.customer_no.toLowerCase().includes(q)),
      )
      .slice(0, 25);
  }, [customers, customerSearch]);

  const newTotalPaise = useMemo(() => {
    const lineTotals = items.map((it) => ({
      lineTotalPaise: calculateLineTotal(parseMilli(it.qtyText), parsePaise(it.priceText)),
    }));
    return calculateSaleTotal(lineTotals);
  }, [items]);

  const handleStepQty = (key: string, delta: number) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.key !== key) return it;
        const current = Number(it.qtyText) || 0;
        const step = ['pc', 'pkt', 'box', 'bottle'].includes(it.baseUnit) ? 1 : 0.25;
        const next = Math.max(step, Number((current + Math.sign(delta) * step).toFixed(3)));
        return { ...it, qtyText: String(next) };
      }),
    );
  };

  const handleRemoveItem = (key: string) => {
    if (items.length <= 1) {
      Alert.alert('Cannot Remove', 'A bill must have at least one item.');
      return;
    }
    setItems((prev) => prev.filter((it) => it.key !== key));
  };

  const handleAddProduct = (prod: ProductWithStock) => {
    setItems((prev) => {
      const existing = prev.find((it) => it.productId === prod.id);
      if (existing) {
        const next = Number(((Number(existing.qtyText) || 0) + 1).toFixed(3));
        return prev.map((it) =>
          it.productId === prod.id ? { ...it, qtyText: String(next) } : it,
        );
      }
      return [
        ...prev,
        {
          key: `${prod.id}_${Date.now()}`,
          productId: prod.id,
          name: prod.name,
          unit: prod.unit,
          baseUnit: prod.unit,
          unitId: null,
          unitFactorMilli: 1000,
          qtyText: '1',
          priceText: String(Number((prod.price_paise / 100).toFixed(2))),
        },
      ];
    });
    setShowProductPicker(false);
    setProductSearch('');
  };

  const handleSave = async () => {
    if (!saleId || saving) return;

    const preparedItems = items.map((it) => {
      const qtyMilli = parseMilli(it.qtyText);
      let baseQtyMilli = 0;
      try {
        baseQtyMilli = toBaseMilli(qtyMilli, it.unitFactorMilli);
      } catch {
        baseQtyMilli = 0;
      }
      return {
        productId: it.productId,
        qtyMilli,
        unitPricePaise: parsePaise(it.priceText),
        unitId: it.unitId,
        unitName: it.unit,
        unitFactorMilli: it.unitFactorMilli,
        baseQtyMilli,
        baseUnit: it.baseUnit,
        name: it.name,
      };
    });

    const invalid = preparedItems.find(
      (it) =>
        it.qtyMilli <= 0 ||
        it.baseQtyMilli <= 0 ||
        it.unitPricePaise <= 0 ||
        (['pc', 'pkt', 'box', 'bottle'].includes(it.baseUnit) && it.baseQtyMilli % 1000 !== 0),
    );
    if (invalid) {
      Alert.alert('Invalid Item', `Please enter valid quantity and price for ${invalid.name}.`);
      return;
    }

    if (payment === 'CREDIT' && !customerId) {
      Alert.alert('Customer Required', 'Please select a customer for a Credit bill.');
      return;
    }

    setSaving(true);
    try {
      const db = await getDatabase();
      const result = await db.sales.editSale({
        saleId,
        customerId,
        payment,
        items: preparedItems.map(({ productId, qtyMilli, unitPricePaise, unitId, unitName, unitFactorMilli, baseQtyMilli }) => ({
          productId,
          qtyMilli,
          unitPricePaise,
          unitId,
          unitName,
          unitFactorMilli,
          baseQtyMilli,
        })),
        editedBy: user?.id || 'owner',
      });

      runSyncCycle().catch(() => {});
      Alert.alert('Bill Updated', `Saved as ${result.billNo} (${formatMoney(result.totalPaise)}).`);
      onSaved(result.billNo);
    } catch (err: any) {
      Alert.alert('Edit Failed', err?.message || 'Unable to update bill.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>Edit Bill · {billNo}</Text>
            <Text style={styles.subtitle}>Updates stock & replaces original bill</Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn} disabled={saving}>
            <Text style={styles.closeBtnText}>Cancel</Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.colors.brand.primary} />
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
            {/* Payment Mode */}
            <View style={styles.sectionCard}>
              <Text style={styles.sectionLabel}>PAYMENT MODE</Text>
              <View style={styles.modeRow}>
                {(['CASH', 'UPI', 'CREDIT'] as const).map((mode) => {
                  const active = payment === mode;
                  return (
                    <TouchableOpacity
                      key={mode}
                      style={[styles.modeBtn, active && styles.modeBtnActive]}
                      onPress={() => setPayment(mode)}
                    >
                      <Text style={[styles.modeBtnText, active && styles.modeBtnTextActive]}>
                        {mode}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Customer */}
            <View style={styles.sectionCard}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sectionLabel}>CUSTOMER</Text>
                  <Text style={styles.customerName}>
                    {selectedCustomer
                      ? `${selectedCustomer.name}${selectedCustomer.customer_no ? ` · ${selectedCustomer.customer_no}` : ''}`
                      : 'Walk-in Customer'}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.smallActionBtn}
                  onPress={() => setShowCustomerPicker((v) => !v)}
                >
                  <Text style={styles.smallActionText}>
                    {showCustomerPicker ? 'Hide' : 'Change'}
                  </Text>
                </TouchableOpacity>
              </View>

              {showCustomerPicker ? (
                <View style={styles.pickerBox}>
                  <TextInput
                    style={styles.searchInput}
                    placeholder="Search customer name or phone..."
                    placeholderTextColor={theme.colors.text.muted}
                    value={customerSearch}
                    onChangeText={setCustomerSearch}
                  />
                  {payment !== 'CREDIT' ? (
                    <TouchableOpacity
                      style={styles.pickerOption}
                      onPress={() => {
                        setCustomerId(null);
                        setShowCustomerPicker(false);
                      }}
                    >
                      <Text style={styles.pickerOptionTitle}>Walk-in Customer (None)</Text>
                    </TouchableOpacity>
                  ) : null}
                  {filteredCustomers.map((c) => (
                    <TouchableOpacity
                      key={c.id}
                      style={styles.pickerOption}
                      onPress={() => {
                        setCustomerId(c.id);
                        setShowCustomerPicker(false);
                      }}
                    >
                      <Text style={styles.pickerOptionTitle}>{c.name}</Text>
                      <Text style={styles.pickerOptionSub}>
                        {c.phone || 'No phone'}
                        {c.customer_no ? ` · ${c.customer_no}` : ''}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
            </View>

            {/* Items */}
            <View style={styles.sectionCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionLabel}>ITEMS ({items.length})</Text>
                <TouchableOpacity
                  style={styles.smallActionBtn}
                  onPress={() => setShowProductPicker((v) => !v)}
                >
                  <Text style={styles.smallActionText}>
                    {showProductPicker ? 'Close Picker' : '+ Add Item'}
                  </Text>
                </TouchableOpacity>
              </View>

              {showProductPicker ? (
                <View style={styles.pickerBox}>
                  <TextInput
                    style={styles.searchInput}
                    placeholder="Search product to add..."
                    placeholderTextColor={theme.colors.text.muted}
                    value={productSearch}
                    onChangeText={setProductSearch}
                  />
                  {filteredProducts.map((p) => (
                    <TouchableOpacity
                      key={p.id}
                      style={styles.pickerOption}
                      onPress={() => handleAddProduct(p)}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={styles.pickerOptionTitle}>{p.name}</Text>
                        <Text style={styles.pickerOptionTitle}>{formatMoney(p.price_paise)}</Text>
                      </View>
                      <Text style={styles.pickerOptionSub}>
                        Stock: {Number((p.stock_milli / 1000).toFixed(3))} {p.unit}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}

              {items.map((item) => {
                const lineTotal = calculateLineTotal(
                  parseMilli(item.qtyText),
                  parsePaise(item.priceText),
                );
                return (
                  <View key={item.key} style={styles.itemCard}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.itemName} numberOfLines={1}>
                        {item.name} ({item.unit})
                      </Text>
                      <TouchableOpacity onPress={() => handleRemoveItem(item.key)}>
                        <Text style={styles.removeText}>Remove</Text>
                      </TouchableOpacity>
                    </View>

                    <View style={styles.itemControlsRow}>
                      <View style={styles.qtyBox}>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() => handleStepQty(item.key, -1)}
                        >
                          <Text style={styles.stepBtnText}>-</Text>
                        </TouchableOpacity>
                        <TextInput
                          style={styles.numInput}
                          keyboardType="decimal-pad"
                          value={item.qtyText}
                          onChangeText={(val) =>
                            setItems((prev) =>
                              prev.map((x) => (x.key === item.key ? { ...x, qtyText: val } : x)),
                            )
                          }
                        />
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() => handleStepQty(item.key, 1)}
                        >
                          <Text style={styles.stepBtnText}>+</Text>
                        </TouchableOpacity>
                      </View>

                      <View style={styles.priceBox}>
                        <Text style={styles.rupeePrefix}>₹</Text>
                        {canEditPrice ? (
                          <TextInput
                            style={styles.priceInput}
                            keyboardType="decimal-pad"
                            value={item.priceText}
                            onChangeText={(val) =>
                              setItems((prev) =>
                                prev.map((x) => (x.key === item.key ? { ...x, priceText: val } : x)),
                              )
                            }
                          />
                        ) : (
                          <Text style={[styles.priceInput, { color: theme.colors.text.secondary }]}>
                            {item.priceText}
                          </Text>
                        )}
                      </View>

                      <Text style={styles.lineTotalText}>{formatMoney(lineTotal)}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </ScrollView>
        )}

        <View style={styles.footer}>
          <View>
            <Text style={styles.footerMeta}>Old: {formatMoney(originalTotalPaise)}</Text>
            <Text style={styles.footerTotal}>New Total: {formatMoney(newTotalPaise)}</Text>
          </View>
          <TouchableOpacity
            style={[styles.saveBtn, (saving || loading) && { opacity: 0.6 }]}
            onPress={handleSave}
            disabled={saving || loading}
          >
            <Text style={styles.saveBtnText}>{saving ? 'Saving...' : 'Save Changes'}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 0,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  subtitle: {
    fontSize: 12,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  closeBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollContent: {
    padding: 14,
    gap: 12,
    paddingBottom: 24,
  },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.muted,
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: theme.colors.brand.primary,
  },
  modeBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.secondary,
  },
  modeBtnTextActive: {
    color: '#FFFFFF',
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  customerName: {
    fontSize: 15,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  smallActionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#EEF2FF',
  },
  smallActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.brand.primaryDark,
  },
  pickerBox: {
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 10,
    gap: 6,
  },
  searchInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: theme.colors.text.primary,
    marginBottom: 4,
  },
  pickerOption: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
  },
  pickerOptionTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  pickerOptionSub: {
    fontSize: 11,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  itemCard: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 10,
    marginTop: 10,
    gap: 8,
  },
  itemName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text.primary,
    paddingRight: 8,
  },
  removeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B91C1C',
  },
  itemControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  qtyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    overflow: 'hidden',
  },
  stepBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#F1F5F9',
  },
  stepBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  numInput: {
    width: 48,
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
    paddingVertical: 4,
  },
  priceBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  rupeePrefix: {
    fontSize: 13,
    color: theme.colors.text.secondary,
    marginRight: 2,
  },
  priceInput: {
    width: 60,
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
    paddingVertical: 2,
  },
  lineTotalText: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.text.primary,
    minWidth: 68,
    textAlign: 'right',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  footerMeta: {
    fontSize: 11,
    color: theme.colors.text.muted,
  },
  footerTotal: {
    fontSize: 16,
    fontWeight: '800',
    color: theme.colors.text.primary,
  },
  saveBtn: {
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 10,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
