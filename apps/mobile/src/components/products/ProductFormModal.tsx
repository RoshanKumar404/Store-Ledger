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
import type { ProductWithStock } from '../../db/repositories/interfaces/product.interface';
import type { CreateProductInput, UpdateProductFields } from '../../services/product.service';

interface ProductFormModalProps {
  visible: boolean;
  productToEdit?: ProductWithStock | null;
  onClose: () => void;
  onSubmitCreate: (input: CreateProductInput) => Promise<string>;
  onSubmitUpdate: (id: string, fields: UpdateProductFields) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

export function ProductFormModal({
  visible,
  productToEdit,
  onClose,
  onSubmitCreate,
  onSubmitUpdate,
  onDelete,
}: ProductFormModalProps) {
  const isEditing = Boolean(productToEdit);

  const [name, setName] = useState('');
  const [unit, setUnit] = useState<'pc' | 'kg' | 'l'>('pc');
  const [priceRupees, setPriceRupees] = useState('');
  const [lowStockInput, setLowStockInput] = useState('');
  const [barcode, setBarcode] = useState('');
  const [initialStockInput, setInitialStockInput] = useState('');
  const [addStockInput, setAddStockInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (productToEdit) {
      setName(productToEdit.name);
      setUnit(productToEdit.unit);
      setPriceRupees((productToEdit.price_paise / 100).toString());
      setLowStockInput(
        productToEdit.unit === 'pc'
          ? Math.round(productToEdit.low_stock_milli / 1000).toString()
          : (productToEdit.low_stock_milli / 1000).toString(),
      );
      setBarcode(productToEdit.barcode || '');
      setInitialStockInput('');
      setAddStockInput('');
    } else {
      setName('');
      setUnit('pc');
      setPriceRupees('');
      setLowStockInput('5');
      setBarcode('');
      setInitialStockInput('');
      setAddStockInput('');
    }
    setErrorMessage(null);
  }, [productToEdit, visible]);

  const handleSubmit = async () => {
    setErrorMessage(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('Product name is required');
      return;
    }

    const parsedPrice = parseFloat(priceRupees);
    if (isNaN(parsedPrice) || parsedPrice < 0) {
      setErrorMessage('Please enter a valid price in Rupees (>= 0)');
      return;
    }
    const pricePaise = Math.round(parsedPrice * 100);

    const parsedLowStock = parseFloat(lowStockInput);
    const lowStockMilli =
      isNaN(parsedLowStock) || parsedLowStock < 0 ? 0 : Math.round(parsedLowStock * 1000);

    const parsedInitialStock = parseFloat(initialStockInput);
    const initialStockMilli =
      !isNaN(parsedInitialStock) && parsedInitialStock > 0
        ? Math.round(parsedInitialStock * 1000)
        : 0;

    const parsedAddStock = parseFloat(addStockInput);
    const addStockMilli =
      !isNaN(parsedAddStock) && parsedAddStock > 0
        ? Math.round(parsedAddStock * 1000)
        : 0;

    setIsSubmitting(true);
    try {
      if (isEditing && productToEdit) {
        await onSubmitUpdate(productToEdit.id, {
          name: trimmedName,
          unit,
          price_paise: pricePaise,
          low_stock_milli: lowStockMilli,
          barcode: barcode.trim() || null,
          add_stock_milli: addStockMilli > 0 ? addStockMilli : undefined,
        });
      } else {
        await onSubmitCreate({
          name: trimmedName,
          unit,
          price_paise: pricePaise,
          low_stock_milli: lowStockMilli,
          barcode: barcode.trim() || null,
          initial_stock_milli: initialStockMilli > 0 ? initialStockMilli : undefined,
        });
      }
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to save product');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = () => {
    if (!productToEdit || !onDelete) return;

    Alert.alert(
      'Delete Product',
      `Are you sure you want to delete "${productToEdit.name}"? This action will queue a sync deletion.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setIsSubmitting(true);
            try {
              await onDelete(productToEdit.id);
              onClose();
            } catch (err: any) {
              setErrorMessage(err?.message || 'Failed to delete product');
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
              {isEditing ? 'Edit Product' : 'Add New Product'}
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
            {/* Product Name */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Product Name *</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder="e.g. Parle-G 100g, Tata Salt 1kg"
                placeholderTextColor={theme.colors.text.muted}
                autoCapitalize="words"
                editable={!isSubmitting}
              />
            </View>

            {/* Unit Selector */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Unit of Measure *</Text>
              <View style={styles.unitSelector}>
                {(['pc', 'kg', 'l'] as const).map((u) => {
                  const isSelected = unit === u;
                  return (
                    <TouchableOpacity
                      key={u}
                      style={[styles.unitOption, isSelected && styles.unitOptionSelected]}
                      onPress={() => setUnit(u)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.unitOptionText, isSelected && styles.unitOptionTextSelected]}>
                        {u === 'pc' ? 'Piece (pc)' : u === 'kg' ? 'Kilogram (kg)' : 'Litre (l)'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Price in Rupees */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Selling Price (₹) *</Text>
              <TextInput
                style={styles.input}
                value={priceRupees}
                onChangeText={setPriceRupees}
                placeholder="0.00"
                placeholderTextColor={theme.colors.text.muted}
                keyboardType="decimal-pad"
                editable={!isSubmitting}
              />
            </View>

            {/* Opening Stock (When Creating) */}
            {!isEditing ? (
              <View style={styles.inputGroup}>
                <View style={styles.labelRow}>
                  <Text style={styles.inputLabel}>Opening Stock Quantity ({unit})</Text>
                  <Text style={styles.inputOptionalLabel}>प्रारंभिक स्टॉक</Text>
                </View>
                <TextInput
                  style={styles.input}
                  value={initialStockInput}
                  onChangeText={setInitialStockInput}
                  placeholder={unit === 'pc' ? 'e.g. 50' : 'e.g. 10.5'}
                  placeholderTextColor={theme.colors.text.muted}
                  keyboardType={unit === 'pc' ? 'number-pad' : 'decimal-pad'}
                  editable={!isSubmitting}
                />
                <Text style={styles.fieldHint}>
                  Units available right now in your store (optional, default 0)
                </Text>
              </View>
            ) : null}

            {/* Current Stock & Add Stock (When Editing) */}
            {isEditing && productToEdit ? (
              <>
                <View style={styles.currentStockCard}>
                  <View style={styles.currentStockLeft}>
                    <Text style={styles.currentStockLabel}>CURRENT STOCK ON HAND</Text>
                    <Text style={styles.currentStockValue}>
                      {productToEdit.unit === 'pc'
                        ? `${Math.round(productToEdit.stock_milli / 1000)} pcs`
                        : `${(productToEdit.stock_milli / 1000).toFixed(2)} ${productToEdit.unit}`}
                    </Text>
                  </View>
                  {productToEdit.stock_milli <= productToEdit.low_stock_milli ? (
                    <View style={styles.lowStockBadge}>
                      <Text style={styles.lowStockBadgeText}>Low Stock</Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.inputGroup}>
                  <View style={styles.labelRow}>
                    <Text style={styles.inputLabel}>+ Add Stock Quantity ({unit})</Text>
                    <Text style={styles.inputOptionalLabel}>नया स्टॉक जोड़ें</Text>
                  </View>
                  <TextInput
                    style={styles.input}
                    value={addStockInput}
                    onChangeText={setAddStockInput}
                    placeholder={unit === 'pc' ? '+ e.g. 25' : '+ e.g. 10.0'}
                    placeholderTextColor={theme.colors.text.muted}
                    keyboardType={unit === 'pc' ? 'number-pad' : 'decimal-pad'}
                    editable={!isSubmitting}
                  />
                  <View style={styles.quickStockRow}>
                    {[1, 5, 10, 25, 50].map((inc) => (
                      <TouchableOpacity
                        key={inc}
                        style={styles.quickStockBtn}
                        onPress={() => {
                          const cur = parseFloat(addStockInput) || 0;
                          setAddStockInput((cur + inc).toString());
                        }}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.quickStockBtnText}>+{inc}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <Text style={styles.fieldHint}>
                    Adds to existing stock and syncs with cloud outbox
                  </Text>
                </View>
              </>
            ) : null}

            {/* Low Stock Alert Threshold */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>
                Low Stock Alert Threshold ({unit})
              </Text>
              <TextInput
                style={styles.input}
                value={lowStockInput}
                onChangeText={setLowStockInput}
                placeholder="e.g. 5"
                placeholderTextColor={theme.colors.text.muted}
                keyboardType="decimal-pad"
                editable={!isSubmitting}
              />
            </View>

            {/* Barcode (Optional) */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Barcode (Optional)</Text>
              <TextInput
                style={styles.input}
                value={barcode}
                onChangeText={setBarcode}
                placeholder="Scan or enter barcode"
                placeholderTextColor={theme.colors.text.muted}
                autoCapitalize="none"
                editable={!isSubmitting}
              />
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
                    {isEditing ? 'Save Changes' : 'Save Product'}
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
  unitSelector: {
    flexDirection: 'row',
    gap: 8,
  },
  unitOption: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.sm,
    paddingVertical: 10,
    alignItems: 'center',
  },
  unitOptionSelected: {
    backgroundColor: '#ECFDF5',
    borderColor: theme.colors.brand.primary,
  },
  unitOptionText: {
    fontSize: 13,
    fontWeight: '500',
    color: theme.colors.text.secondary,
  },
  unitOptionTextSelected: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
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
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  inputOptionalLabel: {
    fontSize: 12,
    color: theme.colors.text.muted,
  },
  fieldHint: {
    fontSize: 12,
    color: theme.colors.text.muted,
    marginTop: 4,
  },
  currentStockCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F1F5F9',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  currentStockLeft: {
    flex: 1,
  },
  currentStockLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.secondary,
    letterSpacing: 0.5,
  },
  currentStockValue: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginTop: 2,
  },
  lowStockBadge: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radii.pill,
  },
  lowStockBadgeText: {
    color: '#DC2626',
    fontSize: 11,
    fontWeight: '700',
  },
  quickStockRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  quickStockBtn: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: theme.radii.pill,
    paddingVertical: 6,
    alignItems: 'center',
  },
  quickStockBtnText: {
    color: '#2563EB',
    fontSize: 13,
    fontWeight: '700',
  },
});
