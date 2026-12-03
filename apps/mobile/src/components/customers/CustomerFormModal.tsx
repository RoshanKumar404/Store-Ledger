import { useState, useEffect } from 'react';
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
  Alert,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import type { CustomerRow, CustomerWithBalance } from '../../db/repositories/interfaces/customer.interface';
import type { CreateCustomerInput, UpdateCustomerFields } from '../../services/customer.service';

interface CustomerFormModalProps {
  visible: boolean;
  customerToEdit?: CustomerWithBalance | null;
  onClose: () => void;
  onSubmitCreate: (input: CreateCustomerInput) => Promise<string>;
  onSubmitUpdate: (id: string, fields: UpdateCustomerFields) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onOpenExisting?: (customer: CustomerRow) => void;
}

export function CustomerFormModal({
  visible,
  customerToEdit,
  onClose,
  onSubmitCreate,
  onSubmitUpdate,
  onDelete,
  onOpenExisting,
}: CustomerFormModalProps) {
  const isEditing = Boolean(customerToEdit);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [phoneMatches, setPhoneMatches] = useState<CustomerRow[]>([]);

  useEffect(() => {
    if (customerToEdit) {
      setName(customerToEdit.name);
      setPhone(customerToEdit.phone || '');
    } else {
      setName('');
      setPhone('');
    }
    setErrorMessage(null);
    setPhoneMatches([]);
  }, [customerToEdit, visible]);

  useEffect(() => {
    if (!visible || customerToEdit) {
      setPhoneMatches([]);
      return;
    }
    const cleaned = phone.trim();
    if (cleaned.length < 4) {
      setPhoneMatches([]);
      return;
    }
    let cancelled = false;
    getDatabase()
      .then((db) => db.customers.findByPhoneMatch(cleaned))
      .then((matches) => {
        if (!cancelled) setPhoneMatches(matches);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [phone, visible, customerToEdit]);

  const handleSubmit = async () => {
    setErrorMessage(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('Customer name is required');
      return;
    }

    const trimmedPhone = phone.trim();

    setIsSubmitting(true);
    try {
      if (isEditing && customerToEdit) {
        await onSubmitUpdate(customerToEdit.id, {
          name: trimmedName,
          phone: trimmedPhone || null,
        });
      } else {
        await onSubmitCreate({
          name: trimmedName,
          phone: trimmedPhone || null,
        });
      }
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to save customer');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = () => {
    if (!customerToEdit || !onDelete) return;

    Alert.alert(
      'Delete Customer',
      `Are you sure you want to delete "${customerToEdit.name}"? This action will queue a sync deletion.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setIsSubmitting(true);
            try {
              await onDelete(customerToEdit.id);
              onClose();
            } catch (err: any) {
              setErrorMessage(err?.message || 'Failed to delete customer');
            } finally {
              setIsSubmitting(false);
            }
          },
        },
      ],
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={true}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.modalBackdrop}
      >
        <View style={styles.sheetContainer}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>
              {isEditing ? 'Edit Customer' : 'Add New Customer'}
            </Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>

          {errorMessage ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <ScrollView style={styles.formScroll} keyboardShouldPersistTaps="handled">
            {/* Customer Name */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Customer Name *</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder="e.g. Ramesh Bhai, Sunita Devi"
                placeholderTextColor={theme.colors.text.muted}
                autoCapitalize="words"
                editable={!isSubmitting}
              />
            </View>

            {/* Phone Number */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Mobile / Phone Number</Text>
              <TextInput
                style={styles.input}
                value={phone}
                onChangeText={setPhone}
                placeholder="e.g. 9876543210"
                placeholderTextColor={theme.colors.text.muted}
                keyboardType="phone-pad"
                editable={!isSubmitting}
              />
              {phoneMatches.length > 0 ? (
                <View style={styles.dupWarningBox}>
                  <Text style={styles.dupWarningText}>
                    A customer with this phone already exists: {phoneMatches[0]!.name}
                    {phoneMatches[0]!.customer_no ? ` (${phoneMatches[0]!.customer_no})` : ''}
                  </Text>
                  {onOpenExisting ? (
                    <TouchableOpacity
                      onPress={() => {
                        onClose();
                        onOpenExisting(phoneMatches[0]!);
                      }}
                      style={styles.dupOpenBtn}
                    >
                      <Text style={styles.dupOpenBtnText}>Open</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* Action Buttons */}
            <View style={styles.actionRow}>
              <TouchableOpacity
                style={[styles.submitButton, isSubmitting && styles.submitButtonDisabled]}
                onPress={handleSubmit}
                disabled={isSubmitting}
                activeOpacity={0.85}
              >
                {isSubmitting ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.submitButtonText}>
                    {isEditing ? 'Save Changes' : 'Save Customer'}
                  </Text>
                )}
              </TouchableOpacity>

              {isEditing && onDelete ? (
                <TouchableOpacity
                  style={styles.deleteButton}
                  onPress={handleDelete}
                  disabled={isSubmitting}
                  activeOpacity={0.85}
                >
                  <Text style={styles.deleteButtonText}>Delete</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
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
    maxHeight: '90%',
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
    fontSize: theme.typography.fontSize.title,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.text.primary,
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
  formScroll: {
    marginBottom: 10,
  },
  inputGroup: {
    marginBottom: 16,
  },
  inputLabel: {
    fontFamily: theme.typography.fontFamily.medium,
    fontSize: theme.typography.fontSize.caption,
    fontWeight: theme.typography.fontWeight.medium,
    color: theme.colors.text.secondary,
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: theme.colors.text.primary,
  },
  actionRow: {
    marginTop: 8,
    gap: 10,
  },
  submitButton: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.pill,
    paddingVertical: 14,
    alignItems: 'center',
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  deleteButton: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: theme.radii.pill,
    paddingVertical: 12,
    alignItems: 'center',
  },
  deleteButtonText: {
    color: '#DC2626',
    fontSize: 15,
    fontWeight: '600',
  },
  dupWarningBox: {
    marginTop: 8,
    padding: 10,
    borderRadius: theme.radii.sm,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  dupWarningText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#92400E',
  },
  dupOpenBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: theme.radii.xs,
    backgroundColor: '#92400E',
  },
  dupOpenBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
