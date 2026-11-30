import { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Modal,
  TouchableOpacity,
  TextInput,
  FlatList,
  ActivityIndicator,
  Alert,
  SafeAreaView,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { useSessionStore } from '../../store/session.store';
import { useCan } from '../../hooks/useCan';
import { runSyncCycle } from '../../services/sync.service';

interface CashCloseModalProps {
  visible: boolean;
  onClose: () => void;
}

interface CashCloseRecord {
  id: string;
  closed_date: string;
  created_by: string;
  counted_paise: number;
  expected_paise?: number | null;
  diff_paise?: number | null;
  closed_at: number;
}

export function CashCloseModal({ visible, onClose }: CashCloseModalProps) {
  const user = useSessionStore((state) => state.user);
  const isOwner = useCan('view_reports');

  const [closes, setCloses] = useState<CashCloseRecord[]>([]);
  const [countedRupees, setCountedRupees] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadCloses = useCallback(async () => {
    setLoading(true);
    try {
      const db = await getDatabase();
      const rows = await db.cashClose.list(20);
      setCloses(rows);
    } catch {
      setCloses([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      loadCloses();
    }
  }, [visible, loadCloses]);

  const handleSaveClose = async () => {
    const parsed = parseFloat(countedRupees.trim());
    if (isNaN(parsed) || parsed < 0) {
      Alert.alert('Invalid Amount', 'Please enter a valid non-negative counted cash amount.');
      return;
    }

    const countedPaise = Math.round(parsed * 100);
    const now = Date.now();
    const closedDate = new Date(now).toISOString().split('T')[0]!;
    const userId = user?.id || 'owner';

    setIsSubmitting(true);
    try {
      const db = await getDatabase();
      await db.cashClose.submit({
        closedDate,
        createdBy: userId,
        countedPaise,
        isOwner,
      });

      setCountedRupees('');
      Alert.alert('Saved', 'Cash count submitted. It will sync with the register on next pull.');
      await loadCloses();
      runSyncCycle().catch(() => {});
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to record cash day close.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>Cash Day Close (रोकड़ मिलान)</Text>
            <Text style={styles.subtitle}>
              {isOwner ? 'Review daily cash register reconciliations' : 'Blind cash register count entry'}
            </Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.doneBtn}>
            <Text style={styles.doneBtnText}>Done</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.content}>
          {/* Form: Count Entry */}
          <View style={styles.formCard}>
            <Text style={styles.formLabel}>
              {isOwner ? 'Record Cash Count for Today:' : 'Counted Register Cash on Hand (₹):'}
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Enter counted amount in Rupees (e.g. 5200)"
              placeholderTextColor={theme.colors.text.muted}
              value={countedRupees}
              onChangeText={setCountedRupees}
              keyboardType="decimal-pad"
            />
            <TouchableOpacity
              style={[styles.submitBtn, countedRupees.trim() === '' && styles.submitBtnDisabled]}
              onPress={handleSaveClose}
              disabled={isSubmitting || countedRupees.trim() === ''}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.submitBtnText}>Submit Cash Count</Text>
              )}
            </TouchableOpacity>
          </View>

          {/* History List for Owner */}
          {isOwner ? (
            <View style={styles.historySection}>
              <Text style={styles.sectionTitle}>Recent Day Closes</Text>
              {loading ? (
                <ActivityIndicator size="small" color={theme.colors.brand.primary} />
              ) : closes.length === 0 ? (
                <Text style={styles.emptyText}>No cash closes recorded yet.</Text>
              ) : (
                <FlatList
                  data={closes}
                  keyExtractor={(c) => c.id}
                  renderItem={({ item }) => {
                    const counted = (item.counted_paise / 100).toFixed(2);
                    const expected =
                      item.expected_paise !== null && item.expected_paise !== undefined
                        ? (item.expected_paise / 100).toFixed(2)
                        : null;
                    const diff =
                      item.diff_paise !== null && item.diff_paise !== undefined
                        ? (item.diff_paise / 100).toFixed(2)
                        : null;
                    const hasDiff = item.diff_paise !== null && item.diff_paise !== 0;

                    return (
                      <View style={styles.closeCard}>
                        <View style={styles.cardRow}>
                          <Text style={styles.closeDate}>{item.closed_date}</Text>
                          <Text style={styles.countedAmount}>Counted: ₹{counted}</Text>
                        </View>
                        {expected !== null ? (
                          <View style={styles.cardRow}>
                            <Text style={styles.expectedText}>Expected: ₹{expected}</Text>
                            {diff !== null ? (
                              <Text style={[styles.diffText, hasDiff && styles.diffTextAlert]}>
                                Variance: {Number(diff) > 0 ? `+₹${diff}` : `₹${diff}`}
                              </Text>
                            ) : null}
                          </View>
                        ) : null}
                      </View>
                    );
                  }}
                />
              )}
            </View>
          ) : null}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.md,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border.subtle,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  subtitle: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },
  doneBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.sm,
  },
  doneBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  content: {
    padding: theme.spacing.md,
    flex: 1,
  },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.card,
    padding: theme.spacing.md,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    marginBottom: theme.spacing.md,
  },
  formLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  input: {
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: theme.colors.text.primary,
    marginBottom: 12,
  },
  submitBtn: {
    backgroundColor: theme.colors.brand.primary,
    paddingVertical: 12,
    borderRadius: theme.radii.md,
    alignItems: 'center',
  },
  submitBtnDisabled: {
    opacity: 0.5,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  historySection: {
    flex: 1,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  emptyText: {
    fontSize: 13,
    color: theme.colors.text.muted,
  },
  closeCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.card,
    padding: theme.spacing.md,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    marginBottom: 8,
  },
  cardRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  closeDate: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  countedAmount: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  expectedText: {
    fontSize: 12,
    color: theme.colors.text.secondary,
  },
  diffText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  diffTextAlert: {
    color: '#B91C1C',
  },
});
