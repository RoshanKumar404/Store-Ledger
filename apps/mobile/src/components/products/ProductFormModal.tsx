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
  Image,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { ProductService } from '../../services/product.service';
import {
  listActiveSuppliers,
  pickAndPersistBillImage,
  recordPurchaseDetailsForStockIn,
} from '../../services/stock-purchase-analytics';
import {
  isCountableUnit,
  parseOptionalQtyToMilli,
  parseQtyToMilli,
  toBaseMilli,
  formatMixedStock,
  type UnitOption,
} from '@kirana/shared';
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
  const [costPriceRupees, setCostPriceRupees] = useState('');
  const [lowStockInput, setLowStockInput] = useState('');
  const [lowStockPackInput, setLowStockPackInput] = useState('');
  const [barcode, setBarcode] = useState('');
  const [initialStockInput, setInitialStockInput] = useState('');
  const [initialStockPackInput, setInitialStockPackInput] = useState('');
  const [addStockInput, setAddStockInput] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [billImageUri, setBillImageUri] = useState<string | null>(null);
  const [unitsList, setUnitsList] = useState<UnitOption[]>([]);
  const [draftPacks, setDraftPacks] = useState<
    Array<{ localKey: string; name: string; count: string; price: string }>
  >([]);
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
      const primarySavedPack = (productToEdit.units ?? []).find(
        (u) => !u.archivedAt && u.factorMilli > 1000,
      );
      if (primarySavedPack) {
        const packCount = Math.floor(productToEdit.low_stock_milli / primarySavedPack.factorMilli);
        const remMilli = productToEdit.low_stock_milli - packCount * primarySavedPack.factorMilli;
        setLowStockPackInput(packCount > 0 ? String(packCount) : '');
        setLowStockInput(
          remMilli > 0 ? String(Number((remMilli / 1000).toFixed(3))) : '',
        );
      } else {
        setLowStockPackInput('');
        setLowStockInput(
          isCountableUnit(productToEdit.unit)
            ? Math.round(productToEdit.low_stock_milli / 1000).toString()
            : Number((productToEdit.low_stock_milli / 1000).toFixed(3)).toString(),
        );
      }
      setBarcode(productToEdit.barcode || '');
      setCostPriceRupees('');
      setSupplierName('');
      setSelectedSupplierId(null);
      setBillImageUri(null);
      setInitialStockInput('');
      setInitialStockPackInput('');
      setAddStockInput('');
      setUnitsList(productToEdit.units ?? []);
      setDraftPacks([]);
    } else {
      setName('');
      setSelectedUnit('pc');
      setIsCustomUnit(false);
      setCustomUnitInput('');
      setPriceRupees('');
      setCostPriceRupees('');
      setLowStockInput('5');
      setLowStockPackInput('');
      setBarcode('');
      setInitialStockInput('');
      setInitialStockPackInput('');
      setAddStockInput('');
      setSupplierName('');
      setSelectedSupplierId(null);
      setBillImageUri(null);
      setUnitsList([]);
      setDraftPacks([{ localKey: `pack-${Date.now()}`, name: '', count: '', price: '' }]);
      if (visible) {
        getDatabase()
          .then((db) => listActiveSuppliers(db))
          .then(setSuppliers)
          .catch(() => {});
      }
    }
    setErrorMessage(null);
  }, [productToEdit, visible]);

  const activeUnitLabel = isCustomUnit ? (customUnitInput.trim() || 'unit') : selectedUnit;
  const finalUnitKey = (isCustomUnit ? customUnitInput.trim().toLowerCase() : selectedUnit) || 'pc';
  const countable = isCountableUnit(finalUnitKey);
  const parsedBasePriceNum = parseFloat(priceRupees);
  const basePricePaisePreview =
    !isNaN(parsedBasePriceNum) && parsedBasePriceNum >= 0 ? Math.round(parsedBasePriceNum * 100) : 0;

  const primaryPack = (() => {
    const saved = unitsList.find((u) => !u.archivedAt && u.factorMilli > 1000);
    if (saved) return { name: saved.name, factorMilli: saved.factorMilli };
    for (const d of draftPacks) {
      const pName = d.name.trim();
      if (!pName || !d.count.trim()) continue;
      try {
        const fMilli = parseQtyToMilli(d.count);
        if (fMilli > 1000) return { name: pName, factorMilli: fMilli };
      } catch {
        // ignore incomplete draft
      }
    }
    return null;
  })();

  const computeTwoBoxTotalMilli = (packText: string, baseText: string): number => {
    const baseMilli = parseOptionalQtyToMilli(baseText);
    if (countable && baseMilli % 1000 !== 0) {
      throw new Error(`Quantity in ${activeUnitLabel} must be a whole number`);
    }
    const packQtyMilli = primaryPack ? parseOptionalQtyToMilli(packText) : 0;
    const packBaseMilli =
      primaryPack && packQtyMilli > 0
        ? toBaseMilli(packQtyMilli, primaryPack.factorMilli, finalUnitKey)
        : 0;
    return packBaseMilli + baseMilli;
  };

  const openingTotalPreview = (() => {
    try {
      return computeTwoBoxTotalMilli(initialStockPackInput, initialStockInput);
    } catch {
      return null;
    }
  })();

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

    const costTrimmed = costPriceRupees.trim();
    if (costTrimmed && !/^\d+(\.\d{1,2})?$/.test(costTrimmed)) {
      setErrorMessage('Enter a valid cost price in Rupees (up to 2 decimal places)');
      return;
    }
    const costPerUnitPaise = costTrimmed ? Math.round(Number(costTrimmed) * 100) : 0;

    // Validate draft pack sizes
    const seenPackNames = new Set<string>(
      unitsList.filter((u) => !u.archivedAt).map((u) => u.name.trim().toLowerCase()),
    );
    const validatedPacks: Array<{ name: string; factorMilli: number; pricePaise: number }> = [];
    for (const d of draftPacks) {
      const pName = d.name.trim();
      const pCount = d.count.trim();
      const pPrice = d.price.trim();
      if (!pName && !pCount && !pPrice) continue;
      if (!pName) {
        setErrorMessage('Enter a pack name (e.g. Box) or remove the empty pack row');
        return;
      }
      if (pName.toLowerCase() === finalUnit.toLowerCase()) {
        setErrorMessage(`Pack name "${pName}" must be different from base unit "${finalUnit}"`);
        return;
      }
      if (seenPackNames.has(pName.toLowerCase())) {
        setErrorMessage(`Duplicate pack name "${pName}"`);
        return;
      }
      seenPackNames.add(pName.toLowerCase());

      let factorMilli: number;
      try {
        factorMilli = parseQtyToMilli(pCount);
      } catch {
        setErrorMessage(`Enter a valid ${finalUnit} count (> 0) for "${pName}"`);
        return;
      }
      if (isCountableUnit(finalUnit) && factorMilli % 1000 !== 0) {
        setErrorMessage(`"${pName}" count must be a whole number of ${finalUnit}`);
        return;
      }
      const parsedUnitPrice = parseFloat(pPrice);
      if (isNaN(parsedUnitPrice) || parsedUnitPrice <= 0) {
        setErrorMessage(`Enter a valid selling price (> 0) for "${pName}"`);
        return;
      }
      validatedPacks.push({
        name: pName,
        factorMilli,
        pricePaise: Math.round(parsedUnitPrice * 100),
      });
    }

    let lowStockMilli = 0;
    try {
      lowStockMilli = computeTwoBoxTotalMilli(lowStockPackInput, lowStockInput);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Invalid low stock alert threshold');
      return;
    }

    let initialStockMilli = 0;
    if (!isEditing) {
      try {
        initialStockMilli = computeTwoBoxTotalMilli(initialStockPackInput, initialStockInput);
      } catch (err: any) {
        setErrorMessage(err?.message || 'Invalid opening stock quantity');
        return;
      }
    }

    let addStockMilli = 0;
    if (isEditing && addStockInput.trim()) {
      try {
        addStockMilli = parseQtyToMilli(addStockInput);
        if (isCountableUnit(finalUnit) && addStockMilli % 1000 !== 0) {
          throw new Error(`Stock must be a whole ${finalUnit} count`);
        }
      } catch (err: any) {
        setErrorMessage(err?.message || 'Invalid stock quantity');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      let targetProductId = productToEdit?.id ?? '';
      if (isEditing && productToEdit) {
        await onSubmitUpdate(productToEdit.id, {
          name: trimmedName,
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

      if (targetProductId && validatedPacks.length > 0) {
        const db = await getDatabase();
        const prodSvc = new ProductService(db);
        for (const pack of validatedPacks) {
          await prodSvc.upsertProductUnit({
            productId: targetProductId,
            name: pack.name,
            factorMilli: pack.factorMilli,
            pricePaise: pack.pricePaise,
          });
        }
      }

      if (!isEditing && targetProductId && (costPerUnitPaise > 0 || billImageUri || supplierName.trim())) {
        const db = await getDatabase();
        if (initialStockMilli > 0) {
          const totalCostPaise =
            costPerUnitPaise > 0 ? Math.round((costPerUnitPaise * initialStockMilli) / 1000) : undefined;
          const qtyDisplay = `${Number((initialStockMilli / 1000).toFixed(3))} ${finalUnit}`;
          await recordPurchaseDetailsForStockIn(db, {
            productId: targetProductId,
            productName: trimmedName,
            baseQtyMilli: initialStockMilli,
            qtyDisplay,
            purchaseTotalPaise: totalCostPaise,
            supplierId: selectedSupplierId,
            supplierName,
            billImageUri,
            notePrefix: 'Opening Stock Batch',
          });
        } else if (costPerUnitPaise > 0) {
          const now = Date.now();
          await db.driver
            .runAsync(
              `INSERT INTO product_cost (product_id, last_cost_paise, avg_cost_paise, updated_at)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(product_id) DO UPDATE SET
                 last_cost_paise = excluded.last_cost_paise,
                 avg_cost_paise = excluded.avg_cost_paise,
                 updated_at = excluded.updated_at;`,
              [targetProductId, costPerUnitPaise, costPerUnitPaise, now],
            )
            .catch(() => {});
          await db.analytics.markDirtyForTimestamp(['PRODUCT', 'SALES'], now).catch(() => {});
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
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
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

          <ScrollView
            style={styles.formScroll}
            contentContainerStyle={{ paddingBottom: 64 }}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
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

            {/* Base unit is chosen at creation and stays stable for saved movements. */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Base Unit *</Text>
              {isEditing ? (
                <View style={styles.customUnitBox}>
                  <Text style={[styles.inputLabel, { marginBottom: 0 }]}>{activeUnitLabel}</Text>
                  <Text style={styles.fieldHint}>
                    This unit stays fixed so existing stock and sales keep the same meaning. Add pack sizes below for boxes or bundles.
                  </Text>
                </View>
              ) : (
                <>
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
                          activeOpacity={0.85}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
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
                      activeOpacity={0.85}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isCustomUnit }}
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
                </>
              )}
            </View>

            {/* Price in Rupees */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Selling Price per {activeUnitLabel} (₹) *</Text>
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

            {/* Pack Sizes (Optional) */}
            <View style={styles.inputGroup}>
              <View style={styles.labelRow}>
                <Text style={styles.inputLabel}>Pack Sizes (optional)</Text>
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

              {draftPacks.map((pack, idx) => {
                let perBaseHint: string | null = null;
                let costsMoreWarning = false;
                const pCountNum = parseFloat(pack.count);
                const pPriceNum = parseFloat(pack.price);
                if (!isNaN(pCountNum) && pCountNum > 0 && !isNaN(pPriceNum) && pPriceNum > 0) {
                  const perBasePaise = Math.round((pPriceNum * 100) / pCountNum);
                  perBaseHint = `That is ₹${(perBasePaise / 100).toFixed(2)} per ${activeUnitLabel}. Conversion stays fixed after saving.`;
                  if (basePricePaisePreview > 0 && perBasePaise > basePricePaisePreview) {
                    costsMoreWarning = true;
                  }
                }
                return (
                  <View
                    key={pack.localKey}
                    style={{
                      backgroundColor: '#F8FAFC',
                      borderWidth: 1,
                      borderColor: '#E2E8F0',
                      borderRadius: 12,
                      padding: 10,
                      marginBottom: 8,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                      <Text style={{ fontSize: 14, fontWeight: '700', color: theme.colors.text.primary }}>1</Text>
                      <TextInput
                        style={[styles.input, { flex: 1, paddingVertical: 8 }]}
                        value={pack.name}
                        onChangeText={(val) =>
                          setDraftPacks((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, name: val } : row)),
                          )
                        }
                        placeholder="Box"
                        placeholderTextColor={theme.colors.text.muted}
                        editable={!isSubmitting}
                      />
                      <Text style={{ fontSize: 14, fontWeight: '700', color: theme.colors.text.primary }}>=</Text>
                      <TextInput
                        style={[styles.input, { flex: 1, paddingVertical: 8 }]}
                        value={pack.count}
                        onChangeText={(val) =>
                          setDraftPacks((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, count: val } : row)),
                          )
                        }
                        placeholder="80"
                        accessibilityLabel={`Base ${activeUnitLabel} count per pack`}
                        placeholderTextColor={theme.colors.text.muted}
                        keyboardType={countable ? 'number-pad' : 'decimal-pad'}
                        editable={!isSubmitting}
                      />
                      <Text style={{ fontSize: 13, fontWeight: '600', color: theme.colors.text.secondary }}>
                        {activeUnitLabel}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={{ fontSize: 14, fontWeight: '700', color: theme.colors.text.primary }}>₹</Text>
                      <TextInput
                        style={[styles.input, { flex: 1, paddingVertical: 8 }]}
                        value={pack.price}
                        onChangeText={(val) =>
                          setDraftPacks((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, price: val } : row)),
                          )
                        }
                        placeholder={`900 per ${pack.name.trim() || 'Pack'}`}
                        accessibilityLabel="Pack selling price in rupees"
                        placeholderTextColor={theme.colors.text.muted}
                        keyboardType="decimal-pad"
                        editable={!isSubmitting}
                      />
                      {draftPacks.length > 1 ? (
                        <TouchableOpacity
                          onPress={() =>
                            setDraftPacks((prev) => prev.filter((_, i) => i !== idx))
                          }
                          disabled={isSubmitting}
                        >
                          <Text style={{ fontSize: 12, fontWeight: '700', color: '#DC2626' }}>Remove</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                    <Text style={[styles.fieldHint, { marginTop: 6 }]}>
                      {perBaseHint ?? 'Conversion stays fixed after saving.'}
                    </Text>
                    {costsMoreWarning ? (
                      <Text style={{ fontSize: 12, color: '#B45309', fontWeight: '600', marginTop: 2 }}>
                        Warning: Pack costs more per {activeUnitLabel} than loose price.
                      </Text>
                    ) : null}
                  </View>
                );
              })}

              <TouchableOpacity
                onPress={() =>
                  setDraftPacks((prev) => [
                    ...prev,
                    { localKey: `pack-${Date.now()}-${prev.length}`, name: '', count: '', price: '' },
                  ])
                }
                disabled={isSubmitting}
                style={{ paddingVertical: 4 }}
              >
                <Text style={{ fontSize: 13, fontWeight: '700', color: theme.colors.text.primary }}>
                  + Add another pack
                </Text>
              </TouchableOpacity>
            </View>

            {/* Opening Stock (When Creating) */}
            {!isEditing ? (
              <View style={styles.inputGroup}>
                <View style={styles.labelRow}>
                  <Text style={styles.inputLabel}>Opening Stock (optional)</Text>
                </View>
                {primaryPack ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <TextInput
                        style={[styles.input, { flex: 1 }]}
                        value={initialStockPackInput}
                        onChangeText={setInitialStockPackInput}
                        placeholder="0"
                        placeholderTextColor={theme.colors.text.muted}
                        keyboardType="decimal-pad"
                        editable={!isSubmitting}
                      />
                      <Text style={{ fontSize: 13, fontWeight: '600', color: theme.colors.text.secondary }}>
                        {primaryPack.name}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: theme.colors.text.primary }}>+</Text>
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <TextInput
                        style={[styles.input, { flex: 1 }]}
                        value={initialStockInput}
                        onChangeText={setInitialStockInput}
                        placeholder="0"
                        placeholderTextColor={theme.colors.text.muted}
                        keyboardType={countable ? 'number-pad' : 'decimal-pad'}
                        editable={!isSubmitting}
                      />
                      <Text style={{ fontSize: 13, fontWeight: '600', color: theme.colors.text.secondary }}>
                        {activeUnitLabel}
                      </Text>
                    </View>
                  </View>
                ) : (
                  <TextInput
                    style={styles.input}
                    value={initialStockInput}
                    onChangeText={setInitialStockInput}
                    placeholder={countable ? 'e.g. 50' : 'e.g. 10.5'}
                    placeholderTextColor={theme.colors.text.muted}
                    keyboardType={countable ? 'number-pad' : 'decimal-pad'}
                    editable={!isSubmitting}
                  />
                )}
                <Text style={styles.fieldHint}>
                  {openingTotalPreview !== null
                    ? `Total: ${Number((openingTotalPreview / 1000).toFixed(3))} ${activeUnitLabel}`
                    : `Units available right now in store (default 0)`}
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
                      {formatMixedStock(productToEdit.stock_milli, productToEdit.unit, productToEdit.units ?? [])}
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
                    placeholder={countable ? '+ e.g. 25' : '+ e.g. 10.0'}
                    placeholderTextColor={theme.colors.text.muted}
                    keyboardType={countable ? 'number-pad' : 'decimal-pad'}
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
              <Text style={styles.inputLabel}>Low Stock Alert</Text>
              {primaryPack ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <TextInput
                      style={[styles.input, { flex: 1 }]}
                      value={lowStockPackInput}
                      onChangeText={setLowStockPackInput}
                      placeholder="0"
                      placeholderTextColor={theme.colors.text.muted}
                      keyboardType="decimal-pad"
                      editable={!isSubmitting}
                    />
                    <Text style={{ fontSize: 13, fontWeight: '600', color: theme.colors.text.secondary }}>
                      {primaryPack.name}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 16, fontWeight: '700', color: theme.colors.text.primary }}>+</Text>
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <TextInput
                      style={[styles.input, { flex: 1 }]}
                      value={lowStockInput}
                      onChangeText={setLowStockInput}
                      placeholder="0"
                      placeholderTextColor={theme.colors.text.muted}
                      keyboardType={countable ? 'number-pad' : 'decimal-pad'}
                      editable={!isSubmitting}
                    />
                    <Text style={{ fontSize: 13, fontWeight: '600', color: theme.colors.text.secondary }}>
                      {activeUnitLabel}
                    </Text>
                  </View>
                </View>
              ) : (
                <TextInput
                  style={styles.input}
                  value={lowStockInput}
                  onChangeText={setLowStockInput}
                  placeholder="e.g. 5"
                  placeholderTextColor={theme.colors.text.muted}
                  keyboardType={countable ? 'number-pad' : 'decimal-pad'}
                  editable={!isSubmitting}
                />
              )}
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

            {/* Cost Price, Supplier & Batch Bill Image (New Product) */}
            {!isEditing ? (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>
                  Cost Price per {activeUnitLabel} (₹, Optional — for Profit)
                </Text>
                <TextInput
                  style={styles.input}
                  value={costPriceRupees}
                  onChangeText={setCostPriceRupees}
                  placeholder="e.g. 9.50"
                  placeholderTextColor={theme.colors.text.muted}
                  keyboardType="decimal-pad"
                  editable={!isSubmitting}
                />
                {costPriceRupees.trim() &&
                /^\d+(\.\d{1,2})?$/.test(costPriceRupees.trim()) &&
                basePricePaisePreview > 0 ? (
                  <Text style={styles.fieldHint}>
                    {(() => {
                      const costP = Math.round(Number(costPriceRupees) * 100);
                      const profitP = basePricePaisePreview - costP;
                      const pct = ((profitP / basePricePaisePreview) * 100).toFixed(1);
                      return `Profit: ₹${(profitP / 100).toFixed(2)} / ${activeUnitLabel} (${pct}%)`;
                    })()}
                  </Text>
                ) : null}

                <Text style={[styles.inputLabel, { marginTop: 14 }]}>
                  From Seller / Supplier (Optional)
                </Text>
                <TextInput
                  style={styles.input}
                  value={supplierName}
                  onChangeText={(txt) => {
                    setSupplierName(txt);
                    setSelectedSupplierId(null);
                  }}
                  placeholder="Search or type seller / supplier name"
                  placeholderTextColor={theme.colors.text.muted}
                  editable={!isSubmitting}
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
                            style={[styles.unitChip, active && styles.unitChipSelected]}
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
                                styles.unitChipText,
                                active && styles.unitChipTextSelected,
                              ]}
                            >
                              {sup.name}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                  </ScrollView>
                ) : null}

                <Text style={[styles.inputLabel, { marginTop: 14 }]}>
                  Batch Purchase Bill Image (Optional)
                </Text>
                {billImageUri ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Image
                      source={{ uri: billImageUri }}
                      style={{
                        width: 60,
                        height: 60,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: '#CBD5E1',
                      }}
                    />
                    <TouchableOpacity
                      style={[styles.quickStockBtn, { flex: 1, alignItems: 'center', paddingVertical: 10 }]}
                      onPress={async () => {
                        const saved = await pickAndPersistBillImage('camera');
                        if (saved) setBillImageUri(saved);
                      }}
                    >
                      <Text style={styles.quickStockBtnText}>Retake</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.deleteButton, { paddingVertical: 10, paddingHorizontal: 14 }]}
                      onPress={() => setBillImageUri(null)}
                    >
                      <Text style={styles.deleteButtonText}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      style={[styles.quickStockBtn, { flex: 1, alignItems: 'center', paddingVertical: 11 }]}
                      onPress={async () => {
                        const saved = await pickAndPersistBillImage('camera');
                        if (saved) setBillImageUri(saved);
                      }}
                    >
                      <Text style={styles.quickStockBtnText}>Camera</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.quickStockBtn, { flex: 1, alignItems: 'center', paddingVertical: 11 }]}
                      onPress={async () => {
                        const saved = await pickAndPersistBillImage('gallery');
                        if (saved) setBillImageUri(saved);
                      }}
                    >
                      <Text style={styles.quickStockBtnText}>Upload from Gallery</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ) : null}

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
    paddingBottom: 16,
    maxHeight: '92%',
    flexShrink: 1,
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
    flexShrink: 1,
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
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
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
