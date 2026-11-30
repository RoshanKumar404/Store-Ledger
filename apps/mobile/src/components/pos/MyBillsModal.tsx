import { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Modal,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  SafeAreaView,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { useSessionStore } from '../../store/session.store';

interface MyBillsModalProps {
  visible: boolean;
  onClose: () => void;
}

interface MyBillRow {
  id: string;
  total_paise: number;
  payment: string;
  sold_at: number;
  decision: string | null;
  review_note: string | null;
}

/**
 * MyBillsModal (§FE-28, §8.3)
 *
 * Salesman view of his own receipts:
 * - Status chips: Unverified (Amber), Verified (Green), Voided (Red with note)
 * - Zero aggregates anywhere (no day total, no week total, no cumulative sales)
 * - Zero flags shown to staff
 */
export function MyBillsModal({ visible, onClose }: MyBillsModalProps) {
  const user = useSessionStore((state) => state.user);
  const [bills, setBills] = useState<MyBillRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const loadBills = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    try {
      const db = await getDatabase();
      const rows = await db.sales.getMyBills(user.id, 50);
      setBills(rows);
    } catch {
      setBills([]);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (visible) {
      loadBills();
    }
  }, [visible, loadBills]);

  const renderStatusChip = (decision: string | null) => {
    if (decision === 'VERIFIED') {
      return (
        <View style={[styles.chip, styles.chipVerified]}>
          <Text style={[styles.chipText, styles.chipTextVerified]}>Verified</Text>
        </View>
      );
    }
    if (decision === 'VOIDED') {
      return (
        <View style={[styles.chip, styles.chipVoided]}>
          <Text style={[styles.chipText, styles.chipTextVoided]}>Voided</Text>
        </View>
      );
    }
    return (
      <View style={[styles.chip, styles.chipUnverified]}>
        <Text style={[styles.chipText, styles.chipTextUnverified]}>Unverified</Text>
      </View>
    );
  };

  const renderItem = ({ item }: { item: MyBillRow }) => {
    const totalRupees = (item.total_paise / 100).toFixed(2);
    const dateStr = new Date(item.sold_at).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });

    return (
      <View style={styles.billCard}>
        <View style={styles.billHeader}>
          <View>
            <Text style={styles.billId}>Bill #{item.id.slice(0, 8).toUpperCase()}</Text>
            <Text style={styles.billMeta}>
              {dateStr} · {item.payment}
            </Text>
          </View>
          <View style={styles.billRight}>
            <Text style={styles.billTotal}>₹{totalRupees}</Text>
            {renderStatusChip(item.decision)}
          </View>
        </View>

        {item.decision === 'VOIDED' && item.review_note ? (
          <View style={styles.voidNoteBox}>
            <Text style={styles.voidNoteText}>
              Owner note: {item.review_note}
            </Text>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>My Bills</Text>
            <Text style={styles.subtitle}>Recent bills created by you</Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>Done</Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={theme.colors.brand.primary} />
          </View>
        ) : bills.length === 0 ? (
          <View style={styles.centerBox}>
            <Text style={styles.emptyText}>No bills recorded yet.</Text>
          </View>
        ) : (
          <FlatList
            data={bills}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            contentContainerStyle={styles.listContent}
          />
        )}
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
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border.subtle,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  subtitle: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },
  closeBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.md,
  },
  closeBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 14,
  },
  centerBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 15,
    color: theme.colors.text.muted,
  },
  listContent: {
    padding: theme.spacing.md,
  },
  billCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.card,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.sm,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
  },
  billHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  billId: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  billMeta: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginTop: 3,
  },
  billRight: {
    alignItems: 'flex-end',
  },
  billTotal: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginBottom: 4,
  },
  chip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: theme.radii.pill,
  },
  chipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  chipVerified: {
    backgroundColor: '#DCFCE7',
  },
  chipTextVerified: {
    color: '#15803D',
  },
  chipVoided: {
    backgroundColor: '#FEE2E2',
  },
  chipTextVoided: {
    color: '#B91C1C',
  },
  chipUnverified: {
    backgroundColor: '#FEF3C7',
  },
  chipTextUnverified: {
    color: '#B45309',
  },
  voidNoteBox: {
    marginTop: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.surface.borderLight,
  },
  voidNoteText: {
    fontSize: 12,
    color: '#B91C1C',
    fontStyle: 'italic',
  },
});
