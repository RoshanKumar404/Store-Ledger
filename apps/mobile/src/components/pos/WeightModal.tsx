import { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { calculateLineTotal } from '@kirana/shared';
import type { CartItem } from '../../hooks/useCart';

interface WeightModalProps {
  visible: boolean;
  item: CartItem | null;
  onClose: () => void;
  onConfirm: (productId: string, qtyMilli: number) => void;
}

const PRESETS = [
  { label: '100g', milli: 100 },
  { label: '250g', milli: 250 },
  { label: '500g', milli: 500 },
  { label: '750g', milli: 750 },
  { label: '1 kg', milli: 1000 },
  { label: '2 kg', milli: 2000 },
  { label: '5 kg', milli: 5000 },
];

export function WeightModal({ visible, item, onClose, onConfirm }: WeightModalProps) {
  const [inputVal, setInputVal] = useState('');

  useEffect(() => {
    if (item) {
      if (item.unit === 'kg') {
        const kg = item.qtyMilli / 1000;
        setInputVal(kg.toString());
      } else {
        const l = item.qtyMilli / 1000;
        setInputVal(l.toString());
      }
    } else {
      setInputVal('');
    }
  }, [item, visible]);

  if (!item) return null;

  const parsedQty = parseFloat(inputVal);
  const currentMilli =
    !isNaN(parsedQty) && parsedQty > 0 ? Math.round(parsedQty * 1000) : 0;
  const calculatedPaise = calculateLineTotal(currentMilli, item.unitPricePaise);
  const calculatedRupees = (calculatedPaise / 100).toFixed(2);
  const unitPriceRupees = (item.unitPricePaise / 100).toFixed(2);

  const handleSelectPreset = (milli: number) => {
    const val = (milli / 1000).toString();
    setInputVal(val);
  };

  const handleSave = () => {
    if (currentMilli > 0) {
      onConfirm(item.productId, currentMilli);
      onClose();
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.sheetContainer}>
          <View style={styles.sheetHeader}>
            <View>
              <Text style={styles.productTitle}>{item.name}</Text>
              <Text style={styles.productRate}>
                Rate: ₹{unitPriceRupees} per {item.unit}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>

          {/* Quick Presets */}
          <Text style={styles.sectionHeading}>Quick Weight Presets</Text>
          <View style={styles.presetsGrid}>
            {PRESETS.map((p) => {
              const isSelected = currentMilli === p.milli;
              return (
                <TouchableOpacity
                  key={p.label}
                  style={[styles.presetChip, isSelected && styles.presetChipActive]}
                  onPress={() => handleSelectPreset(p.milli)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.presetChipText, isSelected && styles.presetChipTextActive]}>
                    {p.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Custom Input */}
          <View style={styles.customInputGroup}>
            <Text style={styles.inputLabel}>Enter Exact Quantity ({item.unit})</Text>
            <View style={styles.inputWrapper}>
              <TextInput
                style={styles.textInput}
                value={inputVal}
                onChangeText={setInputVal}
                placeholder="e.g. 0.250"
                placeholderTextColor={theme.colors.text.muted}
                keyboardType="decimal-pad"
                autoFocus
              />
              <Text style={styles.inputSuffix}>{item.unit.toUpperCase()}</Text>
            </View>
          </View>

          {/* Live Calculated Total Banner */}
          <View style={styles.totalPreviewCard}>
            <Text style={styles.totalPreviewLabel}>Line Total:</Text>
            <Text style={styles.totalPreviewAmount}>₹{calculatedRupees}</Text>
          </View>

          {/* Action Confirm Button */}
          <TouchableOpacity
            style={[styles.confirmBtn, currentMilli <= 0 && styles.confirmBtnDisabled]}
            onPress={handleSave}
            disabled={currentMilli <= 0}
            activeOpacity={0.85}
          >
            <Text style={styles.confirmBtnText}>Apply Quantity ({inputVal || '0'} {item.unit})</Text>
          </TouchableOpacity>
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
  productTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  productRate: {
    fontSize: 13,
    color: theme.colors.text.secondary,
    marginTop: 2,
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
  sectionHeading: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.text.secondary,
    letterSpacing: 0.5,
    marginBottom: 10,
    textTransform: 'uppercase',
  },
  presetsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 20,
  },
  presetChip: {
    backgroundColor: '#F1F5F9',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  presetChipActive: {
    backgroundColor: '#EFE9DF',
    borderColor: theme.colors.brand.primary,
  },
  presetChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  presetChipTextActive: {
    color: theme.colors.brand.primary,
    fontWeight: '700',
  },
  customInputGroup: {
    marginBottom: 18,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.secondary,
    marginBottom: 6,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 14,
  },
  textInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: '600',
    color: theme.colors.text.primary,
    paddingVertical: 10,
  },
  inputSuffix: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.text.muted,
  },
  totalPreviewCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.sm,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  totalPreviewLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  totalPreviewAmount: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.brand.primary,
  },
  confirmBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.pill,
    paddingVertical: 14,
    alignItems: 'center',
  },
  confirmBtnDisabled: {
    opacity: 0.5,
  },
  confirmBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
