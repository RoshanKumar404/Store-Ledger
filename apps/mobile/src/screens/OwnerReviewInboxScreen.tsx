import { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  FlatList,
  Modal,
  TextInput,
  ActivityIndicator,
  Alert,
  SafeAreaView,
  Platform,
  StatusBar,
} from 'react-native';
import { theme } from '../theme/tokens';
import { getDatabase } from '../db';
import { getUserDirectoryName } from '../db/v31-queries';
import { useSessionStore } from '../store/session.store';
import { runSyncCycle, subscribeToSyncUpdates } from '../services/sync.service';
import { ReceiptModal } from '../components/pos/ReceiptModal';
import { Ionicons } from '@expo/vector-icons';

interface OwnerReviewInboxScreenProps {
  onBack: () => void;
}

interface PendingSaleRow {
  id: string;
  bill_no?: string | null;
  created_by: string;
  staff_label?: string | null;
  total_paise: number;
  payment: string;
  sold_at: number;
  flags: string | null;
}

interface PendingExpenseRow {
  id: string;
  category: string;
  title: string;
  amount_paise: number;
  payment_mode: string;
  created_at: number;
  note: string | null;
}

type ReviewTab = 'SALES' | 'EXPENSES';

export function OwnerReviewInboxScreen({ onBack }: OwnerReviewInboxScreenProps) {
  const user = useSessionStore((state) => state.user);
  const [activeTab, setActiveTab] = useState<ReviewTab>('SALES');
  const [sales, setSales] = useState<PendingSaleRow[]>([]);
  const [expenses, setExpenses] = useState<PendingExpenseRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Void/Reject Dialog State
  const [voidModalVisible, setVoidModalVisible] = useState(false);
  const [voidSaleId, setVoidSaleId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [previewSaleId, setPreviewSaleId] = useState<string | null>(null);

  const loadPendingItems = useCallback(async () => {
    setLoading(true);
    try {
      const db = await getDatabase();
      const currentUserId = user?.id || 'owner';

      // 1. Sales to verify (created by staff without decision)
      const salesRows = await db.sales.getPendingReviews(currentUserId, 50);
      const enrichedSales = await Promise.all(
        salesRows.map(async (s) => ({
          ...s,
          staff_label: await getUserDirectoryName(db, s.created_by),
        })),
      );
      setSales(enrichedSales);

      // 2. Pending Expenses (unreviewed)
      const expenseRows = await db.expenses.getPendingReviews(30);
      setExpenses(expenseRows);
    } catch {
      setSales([]);
      setExpenses([]);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    let active = true;
    const unsub = subscribeToSyncUpdates(() => {
      if (active) loadPendingItems();
    });
    (async () => {
      await loadPendingItems();
      await runSyncCycle().catch(() => {});
      if (active) {
        await loadPendingItems();
      }
    })();
    return () => {
      active = false;
      unsub();
    };
  }, [loadPendingItems]);

  // Bulk Verify up to 50 unflagged sales (§FE-32, §BE-28)
  const handleBulkVerifyUnflagged = async () => {
    const unflagged = sales.filter((s) => !s.flags);
    if (unflagged.length === 0) {
      Alert.alert('No Items', 'No unflagged sales available to verify.');
      return;
    }

    const batch = unflagged.slice(0, 50);
    const saleIds = batch.map((s) => s.id);

    setIsSubmitting(true);
    try {
      const db = await getDatabase();
      const reviewerId = user?.id || 'owner';

      await db.sales.verifySales(saleIds, reviewerId);

      Alert.alert('Verified', `Successfully verified ${saleIds.length} sales.`);
      await loadPendingItems();
      runSyncCycle().catch(() => {});
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to verify sales.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Verify single sale
  const handleVerifySingle = async (saleId: string) => {
    setIsSubmitting(true);
    try {
      const db = await getDatabase();
      const reviewerId = user?.id || 'owner';

      await db.sales.verifySales([saleId], reviewerId);

      await loadPendingItems();
      runSyncCycle().catch(() => {});
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to verify sale.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Verify or reject single expense
  const handleReviewExpense = async (expenseId: string, decision: 'APPROVED' | 'REJECTED') => {
    setIsSubmitting(true);
    try {
      const db = await getDatabase();
      const reviewerId = user?.id || 'owner';
      await db.expenses.reviewExpense(expenseId, decision, reviewerId);
      await loadPendingItems();
      runSyncCycle().catch(() => {});
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to review expense.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Void single sale with reason
  const handleConfirmVoid = async () => {
    if (!voidSaleId) return;
    const note = voidReason.trim();
    if (!note) {
      Alert.alert('Required', 'A reason is required to void a sale.');
      return;
    }

    setIsSubmitting(true);
    try {
      const db = await getDatabase();
      const reviewerId = user?.id || 'owner';

      await db.sales.voidSale(voidSaleId, reviewerId, note);

      setVoidModalVisible(false);
      setVoidSaleId(null);
      setVoidReason('');
      Alert.alert('Voided', 'Sale has been voided.');
      await loadPendingItems();
      runSyncCycle().catch(() => {});
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to void sale.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderSaleItem = ({ item }: { item: PendingSaleRow }) => {
    const totalRupees = (item.total_paise / 100).toFixed(2);
    const dateStr = new Date(item.sold_at).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });

    return (
      <View style={styles.card}>
        <TouchableOpacity
          style={styles.cardHeader}
          onPress={() => setPreviewSaleId(item.id)}
          activeOpacity={0.7}
        >
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text style={styles.cardId}>
              {item.bill_no || `Sale #${item.id.slice(0, 8).toUpperCase()}`}
            </Text>
            <Text style={styles.cardMeta}>
              {item.staff_label || 'Staff'} · {dateStr} · {item.payment} · Tap for items ›
            </Text>
          </View>
          <Text style={styles.cardAmount}>₹{totalRupees}</Text>
        </TouchableOpacity>

        {/* Policy Flag Warnings (§BE-28) */}
        {item.flags ? (
          <View style={styles.flagWarningBox}>
            <Text style={styles.flagWarningText}>Anomaly: {item.flags}</Text>
          </View>
        ) : null}

        <View style={styles.actionRow}>
          <TouchableOpacity
            style={styles.verifyBtn}
            onPress={() => handleVerifySingle(item.id)}
            disabled={isSubmitting}
          >
            <Text style={styles.verifyBtnText}>Verify</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.voidBtn}
            onPress={() => {
              setVoidSaleId(item.id);
              setVoidReason('');
              setVoidModalVisible(true);
            }}
            disabled={isSubmitting}
          >
            <Text style={styles.voidBtnText}>Void</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={18} color={theme.colors.text.primary} style={{ marginRight: 4 }} />
          <Text style={styles.backBtnText}>Back</Text>
        </TouchableOpacity>
        <View style={styles.headerTitleGroup}>
          <Text style={styles.headerTitle}>Review Inbox</Text>
          <Text style={styles.headerSubtitle}>
            {sales.length} unverified sales
          </Text>
        </View>
        {activeTab === 'SALES' && sales.length > 0 ? (
          <TouchableOpacity
            style={styles.bulkVerifyBtn}
            onPress={handleBulkVerifyUnflagged}
            disabled={isSubmitting}
          >
            <Text style={styles.bulkVerifyBtnText}>Verify All</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 60 }} />
        )}
      </View>

      {/* Tabs */}
      <View style={styles.tabRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'SALES' && styles.tabBtnActive]}
          onPress={() => setActiveTab('SALES')}
        >
          <Text style={[styles.tabText, activeTab === 'SALES' && styles.tabTextActive]}>
            Sales ({sales.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'EXPENSES' && styles.tabBtnActive]}
          onPress={() => setActiveTab('EXPENSES')}
        >
          <Text style={[styles.tabText, activeTab === 'EXPENSES' && styles.tabTextActive]}>
            Expenses ({expenses.length})
          </Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={theme.colors.brand.primary} />
        </View>
      ) : activeTab === 'SALES' ? (
        sales.length === 0 ? (
          <View style={styles.centerBox}>
            <Text style={styles.emptyText}>All sales are verified! No pending items.</Text>
          </View>
        ) : (
          <FlatList
            data={sales}
            keyExtractor={(s) => s.id}
            renderItem={renderSaleItem}
            contentContainerStyle={styles.listContent}
          />
        )
      ) : (
        <FlatList
          data={expenses}
          keyExtractor={(e) => e.id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <View>
                  <Text style={styles.cardId}>{item.title}</Text>
                  <Text style={styles.cardMeta}>
                    {item.category} · {item.payment_mode} ·{' '}
                    {new Date(item.created_at).toLocaleDateString()}
                  </Text>
                </View>
                <Text style={styles.cardAmount}>
                  ₹{(item.amount_paise / 100).toFixed(2)}
                </Text>
              </View>
              {item.note ? (
                <Text style={{ fontSize: 12, color: theme.colors.text.secondary, marginTop: 4 }}>
                  Note: {item.note}
                </Text>
              ) : null}

              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={styles.verifyBtn}
                  onPress={() => handleReviewExpense(item.id, 'APPROVED')}
                  disabled={isSubmitting}
                >
                  <Text style={styles.verifyBtnText}>Verify</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.voidBtn}
                  onPress={() => handleReviewExpense(item.id, 'REJECTED')}
                  disabled={isSubmitting}
                >
                  <Text style={styles.voidBtnText}>Reject</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        />
      )}

      {/* Void Reason Modal */}
      <Modal visible={voidModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Void Sale</Text>
            <Text style={styles.modalSubtitle}>
              Specify why this sale is being voided. Compensating ledger and stock adjustments will be queued.
            </Text>

            <TextInput
              style={styles.modalInput}
              placeholder="e.g. Mistake entry, customer returned items..."
              placeholderTextColor={theme.colors.text.muted}
              value={voidReason}
              onChangeText={setVoidReason}
              multiline
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setVoidModalVisible(false)}
                disabled={isSubmitting}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={handleConfirmVoid}
                disabled={isSubmitting || voidReason.trim() === ''}
              >
                <Text style={styles.modalConfirmText}>Confirm Void</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <ReceiptModal
        visible={!!previewSaleId}
        saleId={previewSaleId}
        onClose={() => setPreviewSaleId(null)}
      />
    </SafeAreaView>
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
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight ? StatusBar.currentHeight + 10 : 38) : theme.spacing.sm,
    paddingBottom: theme.spacing.sm,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border.subtle,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: theme.colors.surface.input,
    borderRadius: theme.radii.sm,
  },
  backBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  headerTitleGroup: {
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  headerSubtitle: {
    fontSize: 11,
    color: theme.colors.text.secondary,
  },
  bulkVerifyBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.sm,
  },
  bulkVerifyBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border.subtle,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabBtnActive: {
    borderBottomColor: theme.colors.brand.primary,
  },
  tabText: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  tabTextActive: {
    color: theme.colors.brand.primary,
  },
  listContent: {
    padding: theme.spacing.md,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontSize: 14,
    color: theme.colors.text.muted,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.card,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.sm,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  cardId: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  cardMeta: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },
  cardAmount: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  flagWarningBox: {
    backgroundColor: '#FEF2F2',
    padding: 6,
    borderRadius: theme.radii.sm,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  flagWarningText: {
    color: '#B91C1C',
    fontSize: 12,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border.subtle,
  },
  verifyBtn: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    backgroundColor: '#FFEDD5',
    borderRadius: theme.radii.sm,
  },
  verifyBtnText: {
    color: '#C2410C',
    fontSize: 13,
    fontWeight: '600',
  },
  voidBtn: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    backgroundColor: '#FEE2E2',
    borderRadius: theme.radii.sm,
  },
  voidBtnText: {
    color: '#B91C1C',
    fontSize: 13,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg,
    width: '100%',
    maxWidth: 360,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  modalSubtitle: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginTop: 4,
    marginBottom: 12,
  },
  modalInput: {
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    borderRadius: theme.radii.md,
    padding: 10,
    height: 80,
    textAlignVertical: 'top',
    fontSize: 14,
    color: theme.colors.text.primary,
    marginBottom: 16,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  modalCancelBtn: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surface.input,
  },
  modalCancelText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  modalConfirmBtn: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: theme.radii.sm,
    backgroundColor: '#B91C1C',
  },
  modalConfirmText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});
