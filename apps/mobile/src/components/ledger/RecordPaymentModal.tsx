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
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { LedgerService } from '../../services/ledger.service';
import { runSyncCycle } from '../../services/sync.service';
import type { CustomerWithBalance } from '../../db/repositories/interfaces/customer.interface';

interface RecordPaymentModalProps {
  visible: boolean;
  customer: CustomerWithBalance | null;
  onClose: () => void;
  onSuccess: (newBalancePaise: number) => void;
}

export function RecordPaymentModal({
  visible,
  customer,
  onClose,
  onSuccess,
}: RecordPaymentModalProps) {
  const [amountRupeesInput, setAmountRupeesInput] = useState('');
  const [paymentNote, setPaymentNote] = useState('Cash');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (visible && customer?.id) {
      setAmountRupeesInput('');
      setPaymentNote('Cash');
      setErrorMessage(null);
    }
  }, [visible, customer?.id]);

  const currentDueRupees = useMemo(() => {
    if (!customer) return 0;
    return customer.owed_paise / 100;
  }, [customer]);

  const paymentPaise = useMemo(() => {
    const val = parseFloat(amountRupeesInput);
    if (isNaN(val) || val <= 0) return 0;
    return Math.round(val * 100);
  }, [amountRupeesInput]);

  const projectedRemainingRupees = useMemo(() => {
    if (!customer) return '0.00';
    const remainingPaise = Math.max(0, customer.owed_paise - paymentPaise);
    return (remainingPaise / 100).toFixed(2);
  }, [customer, paymentPaise]);

  const quickPresets = useMemo(() => {
    if (!customer || customer.owed_paise <= 0) return [100, 200, 500];
    const due = customer.owed_paise / 100;
    const presets: number[] = [due];
    if (due > 100) presets.push(100);
    if (due > 200) presets.push(200);
    if (due > 500) presets.push(500);
    return Array.from(new Set(presets.filter((p) => p > 0)));
  }, [customer]);

  const handleRecordPayment = async () => {
    if (!customer) return;
    if (paymentPaise <= 0) {
      setErrorMessage('Please enter a valid payment amount greater than 0');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const db = await getDatabase();
      const ledgerService = new LedgerService(db);

      const result = await ledgerService.recordPayment({
        customerId: customer.id,
        amountPaise: paymentPaise,
        refId: paymentNote.trim() || null,
      });

      runSyncCycle().catch(() => {});
      onSuccess(result.newBalancePaise);
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to record payment');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!customer) return null;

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
              <Text style={styles.sheetTitle}>Record Udhaar Payment</Text>
              <Text style={styles.customerSubtitle}>
                {customer.name} {customer.phone ? `· ${customer.phone}` : ''}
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

          {/* Current Due Banner */}
          <View style={styles.dueBanner}>
            <View>
              <Text style={styles.dueLabel}>TOTAL OUTSTANDING UDHAAR</Text>
              <Text style={styles.dueAmount}>₹{currentDueRupees.toFixed(2)}</Text>
            </View>
            <View style={styles.dueStatusBadge}>
              <Text style={styles.dueStatusText}>
                {customer.owed_paise > 0 ? 'Pending Collection' : 'Settled'}
              </Text>
            </View>
          </View>

          {/* Error Banner */}
          {errorMessage ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <ScrollView
            style={styles.contentScroll}
            contentContainerStyle={styles.contentBody}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.inputLabel}>Payment Amount Received (₹):</Text>
            <TextInput
              style={styles.amountInput}
              value={amountRupeesInput}
              onChangeText={(text) => setAmountRupeesInput(text.replace(/[^0-9.]/g, ''))}
              keyboardType="decimal-pad"
              placeholder="Enter amount (e.g. 100.00)"
              placeholderTextColor="#94A3B8"
              editable={!isSubmitting}
              selectTextOnFocus
            />

            {/* Quick Amount Chips */}
            <View style={styles.quickChipsRow}>
              {quickPresets.map((amount) => (
                <TouchableOpacity
                  key={amount}
                  style={[
                    styles.quickChip,
                    amount === currentDueRupees && styles.quickChipFull,
                  ]}
                  onPress={() => setAmountRupeesInput(amount.toString())}
                >
                  <Text
                    style={[
                      styles.quickChipText,
                      amount === currentDueRupees && styles.quickChipFullText,
                    ]}
                  >
                    {amount === currentDueRupees ? `Full (₹${amount.toFixed(2)})` : `₹${amount}`}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              style={styles.noteInput}
              value={paymentNote}
              onChangeText={setPaymentNote}
              placeholder="Payment reference or note (optional)"
              placeholderTextColor="#94A3B8"
            />

            {/* Payment Method / Reference */}
            <Text style={styles.subLabel}>Payment Mode / Note:</Text>
            <View style={styles.modeRow}>
              {['Cash', 'UPI / GPay / PhonePe', 'Bank Transfer'].map((mode) => (
                <TouchableOpacity
                  key={mode}
                  style={[
                    styles.modeChip,
                    paymentNote === mode && styles.modeChipActive,
                  ]}
                  onPress={() => setPaymentNote(mode)}
                >
                  <Text
                    style={[
                      styles.modeChipText,
                      paymentNote === mode && styles.modeChipTextActive,
                    ]}
                  >
                    {mode}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              style={styles.noteInput}
              value={paymentNote}
              onChangeText={setPaymentNote}
              placeholder="Payment reference or note (optional)"
              placeholderTextColor="#94A3B8"
            />

            {/* Projected Remaining Balance Card */}
            {paymentPaise > 0 ? (
              <View style={styles.previewCard}>
                <Text style={styles.previewLabel}>PROJECTED REMAINING BALANCE</Text>
                <Text style={styles.previewAmount}>₹{projectedRemainingRupees}</Text>
                <Text style={styles.previewFormula}>
                  ₹{currentDueRupees.toFixed(2)} - ₹{(paymentPaise / 100).toFixed(2)} = ₹{projectedRemainingRupees}
                </Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={[styles.primaryBtn, paymentPaise <= 0 && styles.primaryBtnDisabled]}
              onPress={handleRecordPayment}
              disabled={isSubmitting || paymentPaise <= 0}
              activeOpacity={0.85}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryBtnText}>
                  Confirm Payment (₹{(paymentPaise / 100).toFixed(2)})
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
    width: '100%',
    paddingBottom: Platform.OS === 'android' ? 16 : 32,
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
  customerSubtitle: {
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
  dueBanner: {
    marginHorizontal: 20,
    marginTop: 14,
    padding: 14,
    borderRadius: theme.radii.md,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dueLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#991B1B',
    letterSpacing: 0.5,
  },
  dueAmount: {
    fontSize: 24,
    fontWeight: '800',
    color: '#991B1B',
    marginTop: 2,
  },
  dueStatusBadge: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    borderColor: '#F87171',
  },
  dueStatusText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#991B1B',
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
  contentScroll: {
    flexGrow: 0,
  },
  contentBody: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 32,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  amountInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 20,
    fontWeight: '800',
    color: theme.colors.brand.primary,
  },
  noteInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13,
    color: theme.colors.text.primary,
    marginBottom: 14,
  },
  quickChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    marginBottom: 16,
  },
  quickChip: {
    backgroundColor: '#F1F5F9',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  quickChipFull: {
    backgroundColor: '#EFE9DF',
    borderColor: '#FDBA74',
  },
  quickChipFullText: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
  },
  subLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
    marginBottom: 6,
  },
  modeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  modeChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: theme.radii.sm,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modeChipActive: {
    backgroundColor: '#EFE9DF',
    borderColor: theme.colors.brand.primary,
  },
  modeChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.text.secondary,
  },
  modeChipTextActive: {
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
  previewAmount: {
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
  primaryBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 24,
  },
  primaryBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
