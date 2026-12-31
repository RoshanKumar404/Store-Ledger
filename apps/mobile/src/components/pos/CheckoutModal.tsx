import { useState, useEffect, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  Modal,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { useSessionStore } from '../../store/session.store';
import { PosService } from '../../services/pos.service';
import { CustomerService } from '../../services/customer.service';
import type { CustomerWithBalance } from '../../db/repositories/interfaces/customer.interface';
import type { CheckoutResult } from '../../db/repositories/interfaces/sale.interface';
import type { CartItem } from '../../hooks/useCart';

interface CheckoutModalProps {
  visible: boolean;
  totalPaise: number;
  cartItems: CartItem[];
  onClose: () => void;
  onSuccess: (result: CheckoutResult) => void;
}

type PaymentMode = 'CASH' | 'UPI' | 'CREDIT';

export function CheckoutModal({
  visible,
  totalPaise,
  cartItems,
  onClose,
  onSuccess,
}: CheckoutModalProps) {
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerWithBalance | null>(null);
  const [customers, setCustomers] = useState<CustomerWithBalance[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [cashReceivedInput, setCashReceivedInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Inline New Customer form state
  const [showNewCustomerForm, setShowNewCustomerForm] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [isCreatingCustomer, setIsCreatingCustomer] = useState(false);

  const totalRupeesNumber = totalPaise / 100;
  const totalRupeesStr = totalRupeesNumber.toFixed(2);

  // Initialize or reset inputs when modal opens
  useEffect(() => {
    if (visible) {
      setPaymentMode('CASH');
      setSelectedCustomer(null);
      setCustomerSearch('');
      setCashReceivedInput(totalRupeesNumber.toFixed(0));
      setErrorMessage(null);
      setShowNewCustomerForm(false);
      setNewCustomerName('');
      setNewCustomerPhone('');

      // Fetch existing customers for picker
      getDatabase().then(async (db) => {
        const custService = new CustomerService(db);
        const list = await custService.getCustomers();
        setCustomers(list);
      });
    }
  }, [visible, totalRupeesNumber]);

  // Cash change due calculation
  const parsedCash = parseFloat(cashReceivedInput);
  const changeDue = useMemo(() => {
    if (isNaN(parsedCash) || parsedCash < totalRupeesNumber) {
      return 0;
    }
    return parsedCash - totalRupeesNumber;
  }, [parsedCash, totalRupeesNumber]);

  // Filtered customer list
  const filteredCustomers = useMemo(() => {
    const trimmed = customerSearch.trim().toLowerCase();
    if (!trimmed) return customers.slice(0, 5);
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(trimmed) ||
        (c.phone && c.phone.includes(trimmed)),
    );
  }, [customers, customerSearch]);

  // Handle inline creation of a new customer right during checkout (§FE-07)
  const handleCreateInlineCustomer = async () => {
    const trimmedName = newCustomerName.trim();
    if (!trimmedName) {
      setErrorMessage('Customer name is required');
      return;
    }

    setIsCreatingCustomer(true);
    setErrorMessage(null);
    try {
      const db = await getDatabase();
      const custService = new CustomerService(db);
      const newId = await custService.createCustomer({
        name: trimmedName,
        phone: newCustomerPhone.trim() || null,
      });

      const updatedList = await custService.getCustomers();
      setCustomers(updatedList);
      const created = updatedList.find((c) => c.id === newId);
      if (created) {
        setSelectedCustomer(created);
      }
      setShowNewCustomerForm(false);
      setNewCustomerName('');
      setNewCustomerPhone('');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to create customer');
    } finally {
      setIsCreatingCustomer(false);
    }
  };

  // Execute POS Checkout
  const handleCompleteSale = async () => {
    setErrorMessage(null);

    if (cartItems.length === 0) {
      setErrorMessage('Cannot checkout with an empty cart');
      return;
    }

    if (paymentMode === 'CREDIT' && !selectedCustomer) {
      setErrorMessage('Credit (Udhaar) sales require selecting a customer');
      return;
    }

    setIsSubmitting(true);
    try {
      const db = await getDatabase();
      const posService = new PosService(db);
      const currentUserId = useSessionStore.getState().user?.id || 'owner';

      const result = await posService.executeCheckout({
        customerId: selectedCustomer?.id ?? null,
        createdBy: currentUserId,
        payment: paymentMode,
        items: cartItems.map((item) => ({
          productId: item.productId,
          qtyMilli: item.qtyMilli,
          unitPricePaise: item.unitPricePaise,
          unitId: item.unitId,
          unitName: item.unitName,
          unitFactorMilli: item.unitFactorMilli,
          baseQtyMilli: item.baseQtyMilli,
        })),
      });

      onSuccess(result);
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Checkout failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.sheetContainer}>
          {/* Header */}
          <View style={styles.sheetHeader}>
            <View>
              <Text style={styles.sheetTitle}>Checkout & Payment</Text>
              <Text style={styles.sheetSubtitle}>Payment & Receipt Details</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>

          {errorMessage ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <ScrollView style={styles.scrollArea} keyboardShouldPersistTaps="handled">
            {/* Grand Total Banner */}
            <View style={styles.totalBanner}>
              <Text style={styles.totalBannerLabel}>GRAND TOTAL TO PAY</Text>
              <Text style={styles.totalBannerAmount}>₹{totalRupeesStr}</Text>
              <Text style={styles.totalBannerItems}>{cartItems.length} items in cart</Text>
            </View>

            {/* Payment Mode Selector */}
            <Text style={styles.sectionTitle}>CHOOSE PAYMENT METHOD</Text>
            <View style={styles.paymentModeRow}>
              {(['CASH', 'UPI', 'CREDIT'] as const).map((mode) => {
                const isSelected = paymentMode === mode;
                return (
                  <TouchableOpacity
                    key={mode}
                    style={[styles.paymentModeBtn, isSelected && styles.paymentModeBtnActive]}
                    onPress={() => setPaymentMode(mode)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.paymentModeText, isSelected && styles.paymentModeTextActive]}>
                      {mode === 'CASH' ? 'Cash' : mode === 'UPI' ? 'UPI / QR' : 'Udhaar (Credit)'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* CASH SPECIFIC: Cash received and Change Due */}
            {paymentMode === 'CASH' ? (
              <View style={styles.cashSection}>
                <Text style={styles.subSectionTitle}>Cash Tendered by Customer (₹)</Text>
                <TextInput
                  style={styles.cashInput}
                  value={cashReceivedInput}
                  onChangeText={setCashReceivedInput}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                />

                {/* Quick Tender Suggestions */}
                <View style={styles.quickCashRow}>
                  {[
                    Math.ceil(totalRupeesNumber),
                    Math.ceil(totalRupeesNumber / 50) * 50 || 50,
                    Math.ceil(totalRupeesNumber / 100) * 100 || 100,
                    500,
                  ]
                    .filter((val, idx, arr) => arr.indexOf(val) === idx && val >= totalRupeesNumber)
                    .map((preset) => (
                      <TouchableOpacity
                        key={preset}
                        style={styles.quickCashChip}
                        onPress={() => setCashReceivedInput(preset.toString())}
                      >
                        <Text style={styles.quickCashChipText}>₹{preset}</Text>
                      </TouchableOpacity>
                    ))}
                </View>

                {/* Change Due Card */}
                <View style={styles.changeDueCard}>
                  <Text style={styles.changeDueLabel}>Change to Return:</Text>
                  <Text style={styles.changeDueAmount}>₹{changeDue.toFixed(2)}</Text>
                </View>
              </View>
            ) : null}

            {/* UPI SPECIFIC: Confirmation Notice */}
            {paymentMode === 'UPI' ? (
              <View style={styles.upiNoticeCard}>
                <Text style={styles.upiNoticeTitle}>UPI / Soundbox Confirmation</Text>
                <Text style={styles.upiNoticeSubtitle}>
                  Please confirm that the customer has scanned the QR code and payment of ₹{totalRupeesStr} is received on your soundbox or phone.
                </Text>
              </View>
            ) : null}

            {/* CUSTOMER SELECTION: Mandatory for Credit, Optional for Cash/UPI */}
            <View style={styles.customerSection}>
              <View style={styles.customerSectionHeader}>
                <Text style={styles.sectionTitle}>
                  {paymentMode === 'CREDIT' ? 'CHOOSE CUSTOMER (MANDATORY)' : 'CUSTOMER (OPTIONAL)'}
                </Text>
                {!showNewCustomerForm ? (
                  <TouchableOpacity
                    onPress={() => setShowNewCustomerForm(true)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.newCustomerLink}>+ New Customer</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              {/* Inline New Customer Form */}
              {showNewCustomerForm ? (
                <View style={styles.inlineCustomerBox}>
                  <Text style={styles.inlineCustomerTitle}>Add New Regular Customer</Text>
                  <TextInput
                    style={styles.inlineInput}
                    placeholder="Customer Name *"
                    placeholderTextColor={theme.colors.text.muted}
                    value={newCustomerName}
                    onChangeText={setNewCustomerName}
                    autoCapitalize="words"
                  />
                  <TextInput
                    style={styles.inlineInput}
                    placeholder="10-digit Phone (Optional)"
                    placeholderTextColor={theme.colors.text.muted}
                    value={newCustomerPhone}
                    onChangeText={setNewCustomerPhone}
                    keyboardType="phone-pad"
                  />
                  <View style={styles.inlineActions}>
                    <TouchableOpacity
                      style={styles.inlineCancelBtn}
                      onPress={() => setShowNewCustomerForm(false)}
                    >
                      <Text style={styles.inlineCancelText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.inlineSaveBtn}
                      onPress={handleCreateInlineCustomer}
                      disabled={isCreatingCustomer}
                    >
                      {isCreatingCustomer ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.inlineSaveText}>Save & Pick</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              ) : selectedCustomer ? (
                /* Selected Customer Card */
                <View style={styles.selectedCustomerCard}>
                  <View style={styles.selectedCustomerInfo}>
                    <Text style={styles.selectedCustomerName}>{selectedCustomer.name}</Text>
                    <Text style={styles.selectedCustomerPhone}>
                      {selectedCustomer.phone || 'No phone'} · Udhaar: ₹
                      {(selectedCustomer.owed_paise / 100).toFixed(2)}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setSelectedCustomer(null)}
                    style={styles.changeCustomerBtn}
                  >
                    <Text style={styles.changeCustomerText}>Change</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                /* Customer Search and Picker List */
                <View>
                  <TextInput
                    style={styles.customerSearchInput}
                    placeholder="Search customer by name or phone..."
                    placeholderTextColor={theme.colors.text.muted}
                    value={customerSearch}
                    onChangeText={setCustomerSearch}
                  />
                  <View style={styles.customerList}>
                    {filteredCustomers.map((cust) => {
                      const owedRupees = (cust.owed_paise / 100).toFixed(2);
                      return (
                        <TouchableOpacity
                          key={cust.id}
                          style={styles.customerRow}
                          onPress={() => {
                            setSelectedCustomer(cust);
                            setCustomerSearch('');
                          }}
                        >
                          <View>
                            <Text style={styles.customerRowName}>{cust.name}</Text>
                            <Text style={styles.customerRowPhone}>
                              {cust.phone || 'No phone'}
                            </Text>
                          </View>
                          <Text style={styles.customerRowOwed}>Udhaar: ₹{owedRupees}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}
            </View>

            {/* Complete Checkout Button */}
            <TouchableOpacity
              style={[styles.completeBtn, isSubmitting && styles.completeBtnDisabled]}
              onPress={handleCompleteSale}
              disabled={isSubmitting}
              activeOpacity={0.88}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.completeBtnText}>
                  Complete {paymentMode} Sale (₹{totalRupeesStr})
                </Text>
              )}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 20,
    paddingHorizontal: 20,
    paddingBottom: 36,
    maxHeight: '92%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  sheetTitle: {
    fontFamily: theme.typography.fontFamily.bold,
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  sheetSubtitle: {
    fontSize: 12,
    color: theme.colors.text.secondary,
  },
  closeBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: 10,
    marginBottom: 12,
  },
  errorText: {
    color: '#991B1B',
    fontSize: 13,
    fontWeight: '500',
  },
  scrollArea: {
    marginBottom: 10,
  },
  totalBanner: {
    backgroundColor: '#00838F',
    borderRadius: theme.radii.card,
    padding: 16,
    alignItems: 'center',
    marginBottom: 20,
  },
  totalBannerLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#E0F7FA',
    letterSpacing: 0.5,
  },
  totalBannerAmount: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 4,
  },
  totalBannerItems: {
    fontSize: 12,
    color: '#E0F7FA',
    marginTop: 2,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.secondary,
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  paymentModeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 20,
  },
  paymentModeBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.pill,
    paddingVertical: 12,
    alignItems: 'center',
  },
  paymentModeBtnActive: {
    backgroundColor: '#EFE9DF',
    borderColor: theme.colors.brand.primary,
  },
  paymentModeText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  paymentModeTextActive: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
  },
  cashSection: {
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.sm,
    padding: 14,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  subSectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
    marginBottom: 6,
  },
  cashInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginBottom: 10,
  },
  quickCashRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  quickCashChip: {
    backgroundColor: '#FFEDD5',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  quickCashChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#C2410C',
  },
  changeDueCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  changeDueLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  changeDueAmount: {
    fontSize: 18,
    fontWeight: '800',
    color: '#C2410C',
  },
  upiNoticeCard: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: theme.radii.sm,
    padding: 14,
    marginBottom: 20,
  },
  upiNoticeTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#166534',
    marginBottom: 4,
  },
  upiNoticeSubtitle: {
    fontSize: 12,
    color: '#C2410C',
    lineHeight: 16,
  },
  customerSection: {
    marginBottom: 24,
  },
  customerSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  newCustomerLink: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.brand.primary,
  },
  inlineCustomerBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.sm,
    padding: 12,
    marginBottom: 10,
  },
  inlineCustomerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  inlineInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  inlineActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  inlineCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  inlineCancelText: {
    fontSize: 13,
    color: theme.colors.text.secondary,
  },
  inlineSaveBtn: {
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: theme.radii.pill,
  },
  inlineSaveText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  selectedCustomerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F1F5F9',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  selectedCustomerInfo: {
    flex: 1,
  },
  selectedCustomerName: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  selectedCustomerPhone: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },
  changeCustomerBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  changeCustomerText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.brand.primary,
  },
  customerSearchInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  customerList: {
    maxHeight: 140,
  },
  customerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  customerRowName: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  customerRowPhone: {
    fontSize: 11,
    color: theme.colors.text.muted,
  },
  customerRowOwed: {
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
  },
  completeBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.pill,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  completeBtnDisabled: {
    opacity: 0.6,
  },
  completeBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
