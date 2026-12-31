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
import { ProductService } from '../../services/product.service';
import type { UnitOption } from '@kirana/shared';
import type { ProductWithStock } from '../../db/repositories/interfaces/product.interface';
import type { CreateProductInput, UpdateProductFields } from '../../services/product.service';

const PRESET_UNITS = [
  { id: 'pc', label: 'Piece (pc)' },
  { id: 'kg', label: 'Kilogram (kg)' },
  { id: 'l', label: 'Litre (l)' },
  { id: 'g', label: 'Gram (g)' },
  { id: 'ml', label: 'MilliLitre (ml)' },
  { id: 'pkt', label: 'Packet (pkt)' },
  { id: 'box', label: 'Box' },
  { id: 'bottle', label: 'Bottle' },
];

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
  const [selectedUnit, setSelectedUnit] = useState<string>('pc');
  const [isCustomUnit, setIsCustomUnit] = useState<boolean>(false);
  const [customUnitInput, setCustomUnitInput] = useState<string>('');
  const [priceRupees, setPriceRupees] = useState('');
  const [lowStockInput, setLowStockInput] = useState('');
  const [barcode, setBarcode] = useState('');
  const [initialStockInput, setInitialStockInput] = useState('');
  const [addStockInput, setAddStockInput] = useState('');
  const [unitsList, setUnitsList] = useState<UnitOption[]>([]);
  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitFactor, setNewUnitFactor] = useState('');
  const [newUnitPrice, setNewUnitPrice] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (productToEdit) {
      setName(productToEdit.name);
      const isPreset = PRESET_UNITS.some((u) => u.id === productToEdit.unit);
      if (isPreset) {
        setSelectedUnit(productToEdit.unit);
        setIsCustomUnit(false);
        setCustomUnitInput('');
      } else {
        setSelectedUnit('custom');
        setIsCustomUnit(true);
        setCustomUnitInput(productToEdit.unit);
      }

      setPriceRupees((productToEdit.price_paise / 100).toString());
      setLowStockInput(
        ['pc', 'pkt', 'box', 'bottle'].includes(productToEdit.unit)
          ? Math.round(productToEdit.low_stock_milli / 1000).toString()
          : (productToEdit.low_stock_milli / 1000).toString(),
      );
      setBarcode(productToEdit.barcode || '');
      setInitialStockInput('');
      setAddStockInput('');
      setUnitsList(productToEdit.units ?? []);
      setNewUnitName('');
      setNewUnitFactor('');
      setNewUnitPrice('');
    } else {
      setName('');
      setSelectedUnit('pc');
      setIsCustomUnit(false);
      setCustomUnitInput('');
      setPriceRupees('');
      setLowStockInput('5');
      setBarcode('');
      setInitialStockInput('');
      setAddStockInput('');
      setUnitsList([]);
      setNewUnitName('');
      setNewUnitFactor('');
      setNewUnitPrice('');
    }
    setErrorMessage(null);
  }, [productToEdit, visible]);

  const activeUnitLabel = isCustomUnit ? (customUnitInput.trim() || 'unit') : selectedUnit;

  const handleSubmit = async () => {
    setErrorMessage(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('Product name is required');
      return;
    }

    const finalUnit = isCustomUnit ? customUnitInput.trim().toLowerCase() : selectedUnit;
    if (!finalUnit) {
      setErrorMessage('Please choose or enter a valid unit of measure');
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
      let targetProductId = productToEdit?.id ?? '';
      if (isEditing && productToEdit) {
        await onSubmitUpdate(productToEdit.id, {
          name: trimmedName,
          unit: finalUnit,
          price_paise: pricePaise,
          low_stock_milli: lowStockMilli,
          barcode: barcode.trim() || null,
          add_stock_milli: addStockMilli > 0 ? addStockMilli : undefined,
        });
      } else {
        targetProductId = await onSubmitCreate({
          name: trimmedName,
          unit: finalUnit,
          price_paise: pricePaise,
          low_stock_milli: lowStockMilli,
          barcode: barcode.trim() || null,
          initial_stock_milli: initialStockMilli > 0 ? initialStockMilli : undefined,
        });
      }

      if (targetProductId && newUnitName.trim() && newUnitFactor.trim()) {
        const parsedFactor = parseFloat(newUnitFactor);
        if (!isNaN(parsedFactor) && parsedFactor > 0) {
          const factorMilli = Math.round(parsedFactor * 1000);
          const parsedUnitPrice = parseFloat(newUnitPrice);
          const unitPricePaise =
            !isNaN(parsedUnitPrice) && parsedUnitPrice >= 0
              ? Math.round(parsedUnitPrice * 100)
              : Math.round((pricePaise * factorMilli) / 1000);
          const db = await getDatabase();
          const prodSvc = new ProductService(db);
          await prodSvc.upsertProductUnit({
            productId: targetProductId,
            name: newUnitName.trim(),
            factorMilli,
            pricePaise: unitPricePaise,
          });
        }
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

            {/* Unit Selector & Custom Editable Unit */}
            <View style={styles.inputGroup}>
              <View style={styles.labelRow}>
                <Text style={styles.inputLabel}>Unit of Measure *</Text>
                <Text style={styles.inputOptionalLabel}>Editable / Custom</Text>
              </View>

              <View style={styles.unitGrid}>
                {PRESET_UNITS.map((u) => {
                  const isSelected = !isCustomUnit && selectedUnit === u.id;
                  return (
                    <TouchableOpacity
                      key={u.id}
                      style={[styles.unitChip, isSelected && styles.unitChipSelected]}
                      onPress={() => {
                        setSelectedUnit(u.id);
                        setIsCustomUnit(false);
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.unitChipText, isSelected && styles.unitChipTextSelected]}>
                        {u.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
                <TouchableOpacity
                  style={[styles.unitChip, isCustomUnit && styles.unitChipSelected]}
                  onPress={() => {
                    setIsCustomUnit(true);
                    setSelectedUnit('custom');
                  }}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.unitChipText, isCustomUnit && styles.unitChipTextSelected]}>
                    + Custom Unit
                  </Text>
                </TouchableOpacity>
              </View>

              {isCustomUnit ? (
                <View style={styles.customUnitBox}>
                  <Text style={styles.fieldHint}>Enter your custom measurement unit:</Text>
                  <TextInput
                    style={styles.customInput}
                    value={customUnitInput}
                    onChangeText={setCustomUnitInput}
                    placeholder="e.g. meter, tin, bundle, dozen, sqft"
                    placeholderTextColor={theme.colors.text.muted}
                    autoCapitalize="none"
                    editable={!isSubmitting}
                  />
                </View>
              ) : null}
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
                  <Text style={styles.inputLabel}>Opening Stock Quantity ({activeUnitLabel})</Text>
                  <Text style={styles.inputOptionalLabel}>Optional</Text>
                </View>
                <TextInput
                  style={styles.input}
                  value={initialStockInput}
                  onChangeText={setInitialStockInput}
                  placeholder={['pc', 'pkt', 'box', 'bottle'].includes(activeUnitLabel) ? 'e.g. 50' : 'e.g. 10.5'}
                  placeholderTextColor={theme.colors.text.muted}
                  keyboardType={['pc', 'pkt', 'box', 'bottle'].includes(activeUnitLabel) ? 'number-pad' : 'decimal-pad'}
                  editable={!isSubmitting}
                />
                <Text style={styles.fieldHint}>
                  Units available right now in store (default 0)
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
                      {['pc', 'pkt', 'box', 'bottle'].includes(productToEdit.unit)
                        ? `${Math.round(productToEdit.stock_milli / 1000)} ${productToEdit.unit}`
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
                    <Text style={styles.inputLabel}>+ Add Stock Quantity ({activeUnitLabel})</Text>
                    <Text style={styles.inputOptionalLabel}>Stock In</Text>
                  </View>
                  <TextInput
                    style={styles.input}
                    value={addStockInput}
                    onChangeText={setAddStockInput}
                    placeholder={['pc', 'pkt', 'box', 'bottle'].includes(activeUnitLabel) ? '+ e.g. 25' : '+ e.g. 10.0'}
                    placeholderTextColor={theme.colors.text.muted}
                    keyboardType={['pc', 'pkt', 'box', 'bottle'].includes(activeUnitLabel) ? 'number-pad' : 'decimal-pad'}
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
                    Adds directly to existing inventory
                  </Text>
                </View>
              </>
            ) : null}

            {/* Low Stock Alert Threshold */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>
                Low Stock Alert Threshold ({activeUnitLabel})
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

            {/* Alternate Sale / Purchase Units (Multi-Unit) */}
            <View style={styles.inputGroup}>
              <View style={styles.labelRow}>
                <Text style={styles.inputLabel}>Alternate Units (Optional)</Text>
                <Text style={styles.inputOptionalLabel}>e.g. Pack, Box</Text>
              </View>
              {unitsList.map((u) => (
                <View
                  key={u.id ?? u.name}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: '#F8FAFC',
                    borderWidth: 1,
                    borderColor: '#E2E8F0',
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    marginBottom: 6,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '600', color: theme.colors.text.primary }}>
                    1 {u.name} = {Number((u.factorMilli / 1000).toFixed(3))} {activeUnitLabel} · ₹
                    {(u.pricePaise / 100).toFixed(u.pricePaise % 100 === 0 ? 0 : 2)}
                  </Text>
                  {u.id ? (
                    <TouchableOpacity
                      onPress={async () => {
                        const db = await getDatabase();
                        const prodSvc = new ProductService(db);
                        await prodSvc.archiveProductUnit(u.id!);
                        setUnitsList((prev) => prev.filter((x) => x.id !== u.id));
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#DC2626' }}>Remove</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ))}
              <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  value={newUnitName}
                  onChangeText={setNewUnitName}
                  placeholder="Unit (e.g. Box)"
                  placeholderTextColor={theme.colors.text.muted}
                  editable={!isSubmitting}
                />
                <TextInput
                  style={[styles.input, { width: 82 }]}
                  value={newUnitFactor}
                  onChangeText={setNewUnitFactor}
                  placeholder={`×${activeUnitLabel}`}
                  placeholderTextColor={theme.colors.text.muted}
                  keyboardType="decimal-pad"
                  editable={!isSubmitting}
                />
                <TextInput
                  style={[styles.input, { width: 82 }]}
                  value={newUnitPrice}
                  onChangeText={setNewUnitPrice}
                  placeholder="₹ Price"
                  placeholderTextColor={theme.colors.text.muted}
                  keyboardType="decimal-pad"
                  editable={!isSubmitting}
                />
              </View>
              <Text style={styles.fieldHint}>
                Example: Box, 300 {activeUnitLabel}, ₹1400. Factor is locked once saved to keep history exact.
              </Text>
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
  unitGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  unitChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
  },
  unitChipSelected: {
    backgroundColor: '#EFE9DF',
    borderColor: theme.colors.brand.primary,
  },
  unitChipText: {
    fontSize: 13,
    fontWeight: '500',
    color: theme.colors.text.secondary,
  },
  unitChipTextSelected: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
  },
  customUnitBox: {
    marginTop: 10,
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  customInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    color: theme.colors.text.primary,
    marginTop: 6,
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
    backgroundColor: '#FFEDD5',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: theme.radii.pill,
    paddingVertical: 6,
    alignItems: 'center',
  },
  quickStockBtnText: {
    color: '#C2410C',
    fontSize: 13,
    fontWeight: '700',
  },
});
