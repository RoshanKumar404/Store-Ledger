import { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Modal,
  TouchableOpacity,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { requestSync } from '../../services/sync.service';
import { useCan } from '../../hooks/useCan';
import type {
  ExpenseCategory,
  ExpenseRecord,
} from '../../db/repositories/interfaces/expense.interface';
import type { StockPurchaseRecord } from '../../db/repositories/interfaces/stock-purchase.interface';
import type { ProductWithStock } from '../../db/repositories/interfaces/product.interface';
import { StockService } from '../../services/stock.service';
import { recordOwnerStockPurchase, pickAndPersistBillImage, listActiveSuppliers } from '../../services/stock-purchase-analytics';

interface AddTransactionModalProps {
  visible: boolean;
  onClose: () => void;
  onTransactionSaved?: () => void;
}

const EXPENSE_CATEGORIES: { id: ExpenseCategory; label: string; sub: string }[] = [
  { id: 'GODOWN', label: 'Godown', sub: 'Warehouse' },
  { id: 'STAFF_SALARY', label: 'Staff Salary', sub: 'Payroll' },
  { id: 'RENT', label: 'Shop Rent', sub: 'Rent' },
  { id: 'ELECTRICITY', label: 'Electricity', sub: 'Utilities' },
  { id: 'TRANSPORT', label: 'Transport', sub: 'Freight' },
  { id: 'TEA_FOOD', label: 'Tea / Food', sub: 'Snacks' },
  { id: 'OTHER', label: 'Other', sub: 'General' },
];

export function AddTransactionModal({
  visible,
  onClose,
  onTransactionSaved,
}: AddTransactionModalProps) {
  const isOwner = useCan('view_reports');
  const [activeTab, setActiveTab] = useState<'EXPENSE' | 'STOCK_PAYMENT'>('EXPENSE');
  const [loading, setLoading] = useState(false);

  // Expense Form State
  const [expenseCategory, setExpenseCategory] = useState<ExpenseCategory>('GODOWN');
  const [expenseTitle, setExpenseTitle] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expensePaymentMode, setExpensePaymentMode] = useState<'CASH' | 'UPI' | 'BANK'>('CASH');
  const [expenseNote, setExpenseNote] = useState('');

  // Stock Purchase Form State
  const [stockName, setStockName] = useState('');
  const [stockQuantity, setStockQuantity] = useState('');
  const [stockAmount, setStockAmount] = useState('');
  const [stockPaidNow, setStockPaidNow] = useState('');
  const [stockPaymentMode, setStockPaymentMode] = useState<'CASH' | 'UPI' | 'BANK'>('CASH');
  const [stockInvoiceNo, setStockInvoiceNo] = useState('');
  const [stockImageUri, setStockImageUri] = useState('');
  const [stockNote, setStockNote] = useState('');
  const [stockProducts, setStockProducts] = useState<ProductWithStock[]>([]);
  const [stockProductSearch, setStockProductSearch] = useState('');
  const [selectedStockProduct, setSelectedStockProduct] = useState<ProductWithStock | null>(null);
  const [stockSuppliers, setStockSuppliers] = useState<Array<{ id: string; name: string }>>([]);

  // Edit Tracking
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);

  // Recent History
  const [recentExpenses, setRecentExpenses] = useState<ExpenseRecord[]>([]);
  const [recentStockPurchases, setRecentStockPurchases] = useState<StockPurchaseRecord[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const loadHistory = useCallback(async () => {
    try {
      const db = await getDatabase();
      const expenses = await db.expenses.list({ limit: 10 });
      let purchases: StockPurchaseRecord[] = [];
      if (isOwner) {
        purchases = await db.stockPurchases.list({ limit: 10 }).catch(() => []);
        const [products, suppliers] = await Promise.all([
          db.products.findAllWithStock(),
          listActiveSuppliers(db),
        ]);
        setStockProducts(products);
        setStockSuppliers(suppliers);
      }
      setRecentExpenses(expenses);
      setRecentStockPurchases(purchases);
    } catch {
      // Handled silently
    }
  }, [isOwner]);

  useEffect(() => {
    if (visible) {
      loadHistory();
    }
  }, [visible, loadHistory]);

  const resetExpenseForm = () => {
    setEditingExpenseId(null);
    setExpenseCategory('GODOWN');
    setExpenseTitle('');
    setExpenseAmount('');
    setExpensePaymentMode('CASH');
    setExpenseNote('');
  };

  const resetStockForm = () => {
    setStockName('');
    setStockQuantity('');
    setStockAmount('');
    setStockPaidNow('');
    setStockPaymentMode('CASH');
    setStockInvoiceNo('');
    setStockImageUri('');
    setStockNote('');
    setStockProductSearch('');
    setSelectedStockProduct(null);
  };

  const handleSaveExpense = async () => {
    const title = expenseTitle.trim();
    if (!title) {
      Alert.alert('Required', 'Please enter an expense title or description.');
      return;
    }

    const amountNum = parseFloat(expenseAmount.trim());
    if (isNaN(amountNum) || amountNum <= 0) {
      Alert.alert('Invalid Amount', 'Please enter a valid expense amount in Rupees.');
      return;
    }

    const amountPaise = Math.round(amountNum * 100);

    setLoading(true);
    try {
      const db = await getDatabase();
      if (editingExpenseId) {
        await db.expenses.update(editingExpenseId, {
          category: expenseCategory,
          title,
          amount_paise: amountPaise,
          payment_mode: expensePaymentMode,
          note: expenseNote.trim() || null,
        });
        Alert.alert('Updated', 'Expense updated successfully.');
      } else {
        await db.expenses.create({
          category: expenseCategory,
          title,
          amount_paise: amountPaise,
          payment_mode: expensePaymentMode,
          note: expenseNote.trim() || null,
        });
        Alert.alert('Success', 'Expense recorded successfully.');
      }

      resetExpenseForm();
      await loadHistory();
      requestSync('expense_save').catch(() => {});
      if (onTransactionSaved) onTransactionSaved();
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to save expense');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveStockPurchase = async () => {
    const name = stockName.trim();
    if (!name) {
      Alert.alert('Required', 'Please enter or select the supplier.');
      return;
    }

    if (!selectedStockProduct) {
      Alert.alert('Required', 'Select the product that was received.');
      return;
    }

    const quantityNum = Number(stockQuantity.trim());
    const quantityMilli = Math.round(quantityNum * 1000);
    if (
      !Number.isFinite(quantityNum) ||
      quantityMilli <= 0 ||
      !Number.isSafeInteger(quantityMilli) ||
      Math.abs(quantityNum - quantityMilli / 1000) > 0.000001
    ) {
      Alert.alert('Invalid Quantity', `Enter a valid quantity in ${selectedStockProduct.unit}.`);
      return;
    }

    const amountNum = Number(stockAmount.trim());
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      Alert.alert('Invalid Total', 'Enter the full purchase cost. Use the amount due on credit purchases too.');
      return;
    }
    const paidNowNum = stockPaidNow.trim() ? Number(stockPaidNow.trim()) : 0;
    if (!Number.isFinite(paidNowNum) || paidNowNum < 0 || paidNowNum > amountNum) {
      Alert.alert('Invalid Payment', 'Amount paid now must be between ₹0 and the full purchase cost.');
      return;
    }

    const amountPaise = Math.round(amountNum * 100);
    const paidNowPaise = Math.round(paidNowNum * 100);

    setLoading(true);
    try {
      const db = await getDatabase();
      const stockService = new StockService(db);
      const stockResult = await stockService.addStock({
        productId: selectedStockProduct.id,
        deltaMilli: quantityMilli,
        reason: 'PURCHASE',
        purchaseTotalPaise: amountPaise,
      });
      await recordOwnerStockPurchase(db, {
        productId: selectedStockProduct.id,
        productName: selectedStockProduct.name,
        baseQtyMilli: quantityMilli,
        qtyDisplay: `${quantityNum} ${selectedStockProduct.unit}`,
        purchaseTotalPaise: amountPaise,
        amountPaidPaise: paidNowPaise,
        paymentMethod: paidNowPaise > 0 ? stockPaymentMode : null,
        invoiceNo: stockInvoiceNo.trim() || null,
        supplierName: name,
        billImageUri: stockImageUri || null,
        stockMovementId: stockResult.movementId,
        costAlreadyAdded: true,
        notePrefix: 'Transaction Stock-In',
      });

      resetStockForm();
      await loadHistory();
      requestSync('stock_purchase_save').catch(() => {});
      if (onTransactionSaved) onTransactionSaved();
      Alert.alert('Success', `${selectedStockProduct.name} stock and supplier payment were recorded.`);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to save stock payment');
    } finally {
      setLoading(false);
    }
  };

  const handleStartEditExpense = (record: ExpenseRecord) => {
    setActiveTab('EXPENSE');
    setEditingExpenseId(record.id);
    setExpenseCategory(record.category);
    setExpenseTitle(record.title);
    setExpenseAmount((record.amount_paise / 100).toString());
    setExpensePaymentMode(record.payment_mode);
    setExpenseNote(record.note || '');
    setShowHistory(false);
  };

  const handleDeleteExpense = async (id: string) => {
    Alert.alert('Delete Expense', 'Are you sure you want to delete this expense entry?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const db = await getDatabase();
          await db.expenses.delete(id);
          if (editingExpenseId === id) resetExpenseForm();
          await loadHistory();
          if (onTransactionSaved) onTransactionSaved();
        },
      },
    ]);
  };

  const filteredStockProducts = stockProducts
    .filter((product) => product.name.toLowerCase().includes(stockProductSearch.trim().toLowerCase()))
    .slice(0, 8);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={true}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.modalOverlay}
      >
        <View style={styles.cardContainer}>
          {/* Header */}
          <View style={styles.headerRow}>
            <View>
              <Text style={styles.headerTitle}>
                {editingExpenseId ? 'Edit Transaction' : 'Record Transaction'}
              </Text>
              <Text style={styles.headerSub}>Store Expense & Stock Purchase</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Text style={styles.closeBtnText}>X</Text>
            </TouchableOpacity>
          </View>

          {/* 2-Tab Selector */}
          <View style={styles.tabTrack}>
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'EXPENSE' && styles.tabBtnActive]}
              onPress={() => {
                setActiveTab('EXPENSE');
                setShowHistory(false);
              }}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabBtnText, activeTab === 'EXPENSE' && styles.tabBtnTextActive]}>
                Store Expense
              </Text>
            </TouchableOpacity>

            {isOwner ? (
              <TouchableOpacity
                style={[styles.tabBtn, activeTab === 'STOCK_PAYMENT' && styles.tabBtnActive]}
                onPress={() => {
                  setActiveTab('STOCK_PAYMENT');
                  setShowHistory(false);
                }}
                activeOpacity={0.8}
              >
                <Text style={[styles.tabBtnText, activeTab === 'STOCK_PAYMENT' && styles.tabBtnTextActive]}>
                  New Stock Payment
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {/* Toggle between Form and Recent History */}
          <View style={styles.historyToggleRow}>
            <TouchableOpacity
              onPress={() => setShowHistory(!showHistory)}
              style={styles.historyToggleBtn}
            >
              <Text style={styles.historyToggleText}>
                {showHistory
                  ? '← Back to Entry Form'
                  : `View Recent Entries (${activeTab === 'EXPENSE' ? recentExpenses.length : recentStockPurchases.length}) ›`}
              </Text>
            </TouchableOpacity>

            {editingExpenseId && !showHistory ? (
              <TouchableOpacity
                onPress={resetExpenseForm}
                style={styles.cancelEditBtn}
              >
                <Text style={styles.cancelEditText}>Cancel Edit</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <ScrollView style={styles.scrollArea} keyboardShouldPersistTaps="handled">
            {showHistory ? (
              /* Recent History List with Edit/Delete Actions */
              <View style={styles.historyList}>
                {activeTab === 'EXPENSE' ? (
                  recentExpenses.length === 0 ? (
                    <Text style={styles.emptyHistoryText}>No expense entries recorded yet.</Text>
                  ) : (
                    recentExpenses.map((exp) => (
                      <View key={exp.id} style={styles.historyItemCard}>
                        <View style={styles.historyItemLeft}>
                          <View style={styles.categoryBadge}>
                            <Text style={styles.categoryBadgeText}>{exp.category.replace('_', ' ')}</Text>
                          </View>
                          <Text style={styles.historyItemTitle}>{exp.title}</Text>
                          <Text style={styles.historyItemMeta}>
                            {new Date(exp.created_at).toLocaleDateString()} · {exp.payment_mode}
                            {exp.note ? ` · ${exp.note}` : ''}
                          </Text>
                        </View>
                        <View style={styles.historyItemRight}>
                          <Text style={styles.historyItemAmount}>
                            ₹{(exp.amount_paise / 100).toFixed(2)}
                          </Text>
                          <View style={styles.historyActionRow}>
                            <TouchableOpacity
                              onPress={() => handleStartEditExpense(exp)}
                              style={styles.editActionBtn}
                            >
                              <Text style={styles.editActionText}>Edit</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => handleDeleteExpense(exp.id)}
                              style={styles.deleteActionBtn}
                            >
                              <Text style={styles.deleteActionText}>Delete</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      </View>
                    ))
                  )
                ) : (
                  recentStockPurchases.length === 0 ? (
                    <Text style={styles.emptyHistoryText}>No stock payment entries recorded yet.</Text>
                  ) : (
                    recentStockPurchases.map((purchase) => (
                      <View key={purchase.id} style={styles.historyItemCard}>
                        <View style={styles.historyItemLeft}>
                          <View style={[styles.categoryBadge, { backgroundColor: '#EFE9DF' }]}>
                            <Text style={[styles.categoryBadgeText, { color: '#9A3412' }]}>
                              STOCK PURCHASE
                            </Text>
                          </View>
                          <Text style={styles.historyItemTitle}>{purchase.name}</Text>
                          <Text style={styles.historyItemMeta}>
                            Qty: {purchase.quantity} · {new Date(purchase.created_at).toLocaleDateString()}
                            {purchase.note ? ` · ${purchase.note}` : ''}
                          </Text>
                          {purchase.image_uri ? (
                            <Text style={styles.imageAttachedLabel}>[Receipt image attached]</Text>
                          ) : null}
                        </View>
                        <View style={styles.historyItemRight}>
                          <Text style={styles.historyItemAmount}>
                            ₹{(purchase.amount_paise / 100).toFixed(2)}
                          </Text>
                        </View>
                      </View>
                    ))
                  )
                )}
              </View>
            ) : activeTab === 'EXPENSE' ? (
              /* TAB 1: STORE EXPENSE FORM */
              <View style={styles.formContainer}>
                {/* Category Selection Chips */}
                <Text style={styles.fieldLabel}>Choose Category</Text>
                <View style={styles.chipsRow}>
                  {EXPENSE_CATEGORIES.map((cat) => {
                    const isSelected = expenseCategory === cat.id;
                    return (
                      <TouchableOpacity
                        key={cat.id}
                        style={[styles.chip, isSelected && styles.chipActive]}
                        onPress={() => setExpenseCategory(cat.id)}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.chipText, isSelected && styles.chipTextActive]}>
                          {cat.label}
                        </Text>
                        <Text style={[styles.chipSubText, isSelected && styles.chipSubTextActive]}>
                          {cat.sub}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* Title / Description */}
                <Text style={styles.fieldLabel}>Title *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g., Godown rent Oct, Staff salary Ramesh"
                  placeholderTextColor="#94A3B8"
                  value={expenseTitle}
                  onChangeText={setExpenseTitle}
                />

                {/* Amount */}
                <Text style={styles.fieldLabel}>Amount (₹) *</Text>
                <View style={styles.amountInputRow}>
                  <Text style={styles.currencyPrefix}>₹</Text>
                  <TextInput
                    style={styles.amountInput}
                    placeholder="0.00"
                    placeholderTextColor="#94A3B8"
                    keyboardType="numeric"
                    value={expenseAmount}
                    onChangeText={setExpenseAmount}
                  />
                </View>

                {/* Payment Mode */}
                <Text style={styles.fieldLabel}>Payment Mode</Text>
                <View style={styles.modeRow}>
                  {(['CASH', 'UPI', 'BANK'] as const).map((mode) => (
                    <TouchableOpacity
                      key={mode}
                      style={[styles.modeBtn, expensePaymentMode === mode && styles.modeBtnActive]}
                      onPress={() => setExpensePaymentMode(mode)}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.modeBtnText,
                          expensePaymentMode === mode && styles.modeBtnTextActive,
                        ]}
                      >
                        {mode === 'CASH' ? 'Cash' : mode === 'UPI' ? 'UPI / QR' : 'Bank Transfer'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Note */}
                <Text style={styles.fieldLabel}>Note (Optional)</Text>
                <TextInput
                  style={[styles.input, { height: 60, textAlignVertical: 'top' }]}
                  placeholder="Additional remarks or bill details..."
                  placeholderTextColor="#94A3B8"
                  multiline
                  value={expenseNote}
                  onChangeText={setExpenseNote}
                />

                {/* Submit Button */}
                <TouchableOpacity
                  style={[styles.submitBtn, loading && { opacity: 0.7 }]}
                  onPress={handleSaveExpense}
                  disabled={loading}
                  activeOpacity={0.88}
                >
                  {loading ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.submitBtnText}>
                      {editingExpenseId ? 'Save Changes' : '+ Save Expense'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            ) : (
              /* TAB 2: PRODUCT STOCK-IN + SUPPLIER PAYMENT */
              <View style={styles.formContainer}>
                <Text style={styles.fieldLabel}>Product received *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Search products in stock..."
                  placeholderTextColor="#94A3B8"
                  value={selectedStockProduct?.name ?? stockProductSearch}
                  onChangeText={(value) => {
                    setSelectedStockProduct(null);
                    setStockProductSearch(value);
                  }}
                />
                {!selectedStockProduct && filteredStockProducts.length > 0 ? (
                  <View style={styles.productPickerList}>
                    {filteredStockProducts.map((product) => (
                      <TouchableOpacity
                        key={product.id}
                        style={styles.productPickerItem}
                        onPress={() => {
                          setSelectedStockProduct(product);
                          setStockProductSearch(product.name);
                        }}
                      >
                        <Text style={styles.productPickerName}>{product.name}</Text>
                        <Text style={styles.productPickerStock}>
                          {`${(product.stock_milli / 1000).toFixed(2)} ${product.unit} in stock`}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : null}

                <Text style={styles.fieldLabel}>Quantity received {selectedStockProduct ? `(${selectedStockProduct.unit})` : ''} *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g., 20"
                  placeholderTextColor="#94A3B8"
                  keyboardType="decimal-pad"
                  value={stockQuantity}
                  onChangeText={setStockQuantity}
                />

                <Text style={styles.fieldLabel}>Supplier *</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Search or enter seller name"
                  placeholderTextColor="#94A3B8"
                  value={stockName}
                  onChangeText={setStockName}
                />
                {stockSuppliers.length > 0 ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.supplierPickerRow}>
                    {stockSuppliers.map((supplier) => (
                      <TouchableOpacity
                        key={supplier.id}
                        style={[styles.supplierChip, stockName.trim().toLowerCase() === supplier.name.toLowerCase() && styles.supplierChipActive]}
                        onPress={() => setStockName(supplier.name)}
                      >
                        <Text style={styles.supplierChipText}>{supplier.name}</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                ) : null}

                <Text style={styles.fieldLabel}>Full purchase cost (₹) *</Text>
                <View style={styles.amountInputRow}>
                  <Text style={styles.currencyPrefix}>₹</Text>
                  <TextInput
                    style={styles.amountInput}
                    placeholder="0.00"
                    placeholderTextColor="#94A3B8"
                    keyboardType="numeric"
                    value={stockAmount}
                    onChangeText={setStockAmount}
                  />
                </View>

                <Text style={styles.fieldLabel}>Paid now (₹); remaining amount stays due</Text>
                <View style={styles.amountInputRow}>
                  <Text style={styles.currencyPrefix}>₹</Text>
                  <TextInput
                    style={styles.amountInput}
                    placeholder="0.00"
                    placeholderTextColor="#94A3B8"
                    keyboardType="numeric"
                    value={stockPaidNow}
                    onChangeText={setStockPaidNow}
                  />
                </View>
                <Text style={styles.fieldLabel}>Payment method</Text>
                <View style={styles.modeRow}>
                  {(['CASH', 'UPI', 'BANK'] as const).map((mode) => (
                    <TouchableOpacity
                      key={mode}
                      style={[styles.modeBtn, stockPaymentMode === mode && styles.modeBtnActive]}
                      onPress={() => setStockPaymentMode(mode)}
                    >
                      <Text style={[styles.modeBtnText, stockPaymentMode === mode && styles.modeBtnTextActive]}>{mode}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.fieldLabel}>Invoice number (optional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Invoice / bill number"
                  placeholderTextColor="#94A3B8"
                  value={stockInvoiceNo}
                  onChangeText={setStockInvoiceNo}
                />

                <Text style={styles.fieldLabel}>Purchase bill image (optional)</Text>
                <View style={styles.modeRow}>
                  <TouchableOpacity
                    style={styles.modeBtn}
                    onPress={async () => {
                      const uri = await pickAndPersistBillImage('camera');
                      if (uri) setStockImageUri(uri);
                    }}
                  >
                    <Text style={styles.modeBtnText}>Camera</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.modeBtn}
                    onPress={async () => {
                      const uri = await pickAndPersistBillImage('gallery');
                      if (uri) setStockImageUri(uri);
                    }}
                  >
                    <Text style={styles.modeBtnText}>Gallery</Text>
                  </TouchableOpacity>
                </View>
                {stockImageUri ? <Text style={styles.imageAttachedLabel}>Bill image attached</Text> : null}

                <Text style={styles.fieldLabel}>Note (optional)</Text>
                <TextInput
                  style={[styles.input, { height: 60, textAlignVertical: 'top' }]}
                  placeholder="Purchase details"
                  placeholderTextColor="#94A3B8"
                  multiline
                  value={stockNote}
                  onChangeText={setStockNote}
                />
                {stockAmount.trim() && Number.isFinite(Number(stockAmount)) ? (
                  <Text style={styles.fieldLabel}>
                    Due after this purchase: ₹{Math.max(0, Number(stockAmount) - (Number(stockPaidNow) || 0)).toFixed(2)}
                  </Text>
                ) : null}

                {/* Submit Button */}
                <TouchableOpacity
                  style={[styles.submitBtn, { backgroundColor: '#C2410C' }, loading && { opacity: 0.7 }]}
                  onPress={handleSaveStockPurchase}
                  disabled={loading}
                  activeOpacity={0.88}
                >
                  {loading ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.submitBtnText}>+ Record Stock & Payment</Text>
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
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'flex-end',
  },
  cardContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    paddingBottom: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
  },
  headerSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
  },
  tabTrack: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    padding: 4,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
  },
  tabBtnActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  tabBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  tabBtnTextActive: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
  },
  historyToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 4,
  },
  historyToggleBtn: {
    paddingVertical: 4,
  },
  historyToggleText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#C2410C',
  },
  cancelEditBtn: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  cancelEditText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
  },
  scrollArea: {
    paddingHorizontal: 20,
    marginTop: 8,
  },
  formContainer: {
    paddingBottom: 20,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
    marginTop: 12,
    marginBottom: 6,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 6,
  },
  chip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    alignItems: 'center',
  },
  chipActive: {
    backgroundColor: '#EFE9DF',
    borderColor: theme.colors.brand.primary,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  chipTextActive: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
  },
  chipSubText: {
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 1,
  },
  chipSubTextActive: {
    color: '#C2410C',
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0F172A',
  },
  productPickerList: {
    marginTop: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    overflow: 'hidden',
  },
  productPickerItem: {
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  productPickerName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  productPickerStock: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  supplierPickerRow: {
    marginTop: 8,
    maxHeight: 40,
  },
  supplierChip: {
    marginRight: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
  },
  supplierChipActive: {
    backgroundColor: '#FFEDD5',
    borderColor: '#EA580C',
    borderWidth: 1,
  },
  supplierChipText: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '600',
  },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 14,
  },
  currencyPrefix: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.brand.primary,
    marginRight: 6,
  },
  amountInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: '#FFEDD5',
    borderColor: '#EA580C',
  },
  modeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  modeBtnTextActive: {
    color: '#C2410C',
    fontWeight: '700',
  },
  imageAttachCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  imageUriInput: {
    fontSize: 13,
    color: '#0F172A',
  },
  quickAttachBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  quickAttachText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  submitBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 20,
    shadowColor: theme.colors.brand.primary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 3,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  historyList: {
    paddingBottom: 24,
    gap: 10,
  },
  emptyHistoryText: {
    textAlign: 'center',
    color: '#94A3B8',
    fontSize: 14,
    marginTop: 30,
  },
  historyItemCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  historyItemLeft: {
    flex: 1,
    marginRight: 10,
  },
  categoryBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    marginBottom: 4,
  },
  categoryBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#B45309',
    textTransform: 'uppercase',
  },
  historyItemTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  historyItemMeta: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  imageAttachedLabel: {
    fontSize: 11,
    color: '#C2410C',
    fontStyle: 'italic',
    marginTop: 2,
  },
  historyItemRight: {
    alignItems: 'flex-end',
  },
  historyItemAmount: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  historyActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  editActionBtn: {
    backgroundColor: '#EFE9DF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  editActionText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#C2410C',
  },
  deleteActionBtn: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  deleteActionText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#DC2626',
  },
});
