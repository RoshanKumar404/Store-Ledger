import { memo, useState, useEffect, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Modal,
  TouchableOpacity,
  SectionList,
  ActivityIndicator,
  SafeAreaView,
  TextInput,
  ScrollView,
  Platform,
  StatusBar,
} from 'react-native';
import { formatMoney, formatDateTimeIst, getIstDayStart } from '@kirana/shared';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { useSessionStore } from '../../store/session.store';
import { useCan } from '../../hooks/useCan';
import { ReceiptModal } from './ReceiptModal';
import type { BillsListRow } from '../../db/repositories/interfaces/sale.interface';

interface MyBillsModalProps {
  visible: boolean;
  onClose: () => void;
  dayFilter?: { startMs: number; endMs: number; label: string } | null;
}

const PAGE_SIZE = 30;

function StatusChip({ decision, flagCount }: { decision: string | null; flagCount: number }) {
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
        <Text style={[styles.chipText, styles.chipTextVoided]}>Cancelled</Text>
      </View>
    );
  }
  return (
    <View style={styles.chipRow}>
      <View style={[styles.chip, styles.chipPending]}>
        <Text style={[styles.chipText, styles.chipTextPending]}>Unverified</Text>
      </View>
      {flagCount > 0 ? (
        <View style={[styles.chip, styles.chipVoided]}>
          <Text style={[styles.chipText, styles.chipTextVoided]}>
            {flagCount} Flag{flagCount === 1 ? '' : 's'}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const BillRowCard = memo(function BillRowCard({
  item,
  onPress,
}: {
  item: BillsListRow;
  onPress: (id: string) => void;
}) {
  return (
    <TouchableOpacity style={styles.billCard} onPress={() => onPress(item.id)} activeOpacity={0.75}>
      <View style={styles.billTopRow}>
        <Text style={styles.billNoText}>{item.bill_no || `#${item.id.slice(0, 8).toUpperCase()}`}</Text>
        <Text style={styles.amountText}>{formatMoney(item.total_paise)}</Text>
      </View>
      <View style={styles.billMidRow}>
        <Text style={styles.customerText} numberOfLines={1}>
          {item.customer_name || 'Walk-in Customer'}
          {item.customer_no ? ` · ${item.customer_no}` : ''}
        </Text>
        <Text style={styles.modeText}>{item.payment}</Text>
      </View>
      <View style={styles.billBottomRow}>
        <Text style={styles.dateText}>{formatDateTimeIst(item.sold_at)}</Text>
        <StatusChip decision={item.decision} flagCount={item.flag_count} />
      </View>
      {item.decision === 'VOIDED' && item.review_note ? (
        <View style={styles.noteBox}>
          <Text style={styles.noteText}>Reason: {item.review_note}</Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
});

/**
 * Bills List Modal (§FE-43, v3.1 §5)
 * Keyset-paged on (sold_at, id), escaped LIKE search, role-aware filters, zero aggregates.
 */
export function MyBillsModal({ visible, onClose, dayFilter }: MyBillsModalProps) {
  const user = useSessionStore((state) => state.user);
  const canVerifySales = useCan('verify_sales');

  const [bills, setBills] = useState<BillsListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  const [search, setSearch] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<'CASH' | 'UPI' | 'CREDIT' | undefined>();
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'CANCELLED' | 'UNVERIFIED' | undefined>();
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);

  const fetchPage = useCallback(
    async (cursor: { soldAt: number; id: string } | null, append: boolean) => {
      if (!user?.id) return;
      if (append) setLoadingMore(true);
      else setLoading(true);

      try {
        const db = await getDatabase();
        const rows = await db.sales.queryBillsPage({
          search,
          payment: paymentFilter,
          status: statusFilter,
          createdBy: canVerifySales ? undefined : user.id,
          includeFlagCount: canVerifySales,
          dateFromMs: dayFilter?.startMs,
          dateToMs: dayFilter?.endMs,
          cursor,
          limit: PAGE_SIZE,
        });
        setBills((prev) => (append ? [...prev, ...rows] : rows));
        setHasMore(rows.length === PAGE_SIZE);
      } catch {
        if (!append) setBills([]);
        setHasMore(false);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [user?.id, canVerifySales, search, paymentFilter, statusFilter, dayFilter?.startMs, dayFilter?.endMs],
  );

  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => {
      fetchPage(null, false);
    }, 150);
    return () => clearTimeout(t);
  }, [visible, fetchPage]);

  const handleLoadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore || bills.length === 0) return;
    const last = bills[bills.length - 1]!;
    fetchPage({ soldAt: last.sold_at, id: last.id }, true);
  }, [loading, loadingMore, hasMore, bills, fetchPage]);

  const handleOpenBill = useCallback((id: string) => {
    setSelectedSaleId(id);
  }, []);

  const sections = useMemo(() => {
    const todayStart = getIstDayStart(Date.now());
    const yesterdayStart = todayStart - 86_400_000;
    const grouped = new Map<number, { title: string; data: BillsListRow[]; totalPaise: number }>();

    for (const bill of bills) {
      const dayStart = getIstDayStart(bill.sold_at);
      let group = grouped.get(dayStart);
      if (!group) {
        const formatted = new Date(dayStart + 19_800_000).toLocaleDateString('en-IN', {
          timeZone: 'UTC',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
        const title =
          dayStart === todayStart
            ? `Today · ${formatted}`
            : dayStart === yesterdayStart
              ? `Yesterday · ${formatted}`
              : formatted;
        group = { title, data: [], totalPaise: 0 };
        grouped.set(dayStart, group);
      }
      group.data.push(bill);
      group.totalPaise += bill.total_paise;
    }

    return Array.from(grouped.entries()).map(([dayStart, g]) => ({
      key: String(dayStart),
      title: g.title,
      totalPaise: g.totalPaise,
      data: g.data,
    }));
  }, [bills]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>
              {dayFilter ? `Bills · ${dayFilter.label}` : canVerifySales ? 'Bills History' : 'My Bills'}
            </Text>
            <Text style={styles.subtitle}>Tap any bill to view, share PDF, or print</Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>Close</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.filterSection}>
          <TextInput
            style={styles.searchInput}
            placeholder="Search bill no, customer, phone, code..."
            placeholderTextColor={theme.colors.text.muted}
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsScroll}>
            {(['ALL', 'CASH', 'UPI', 'CREDIT'] as const).map((mode) => {
              const active = (mode === 'ALL' && !paymentFilter) || paymentFilter === mode;
              return (
                <TouchableOpacity
                  key={mode}
                  style={[styles.filterChip, active && styles.filterChipActive]}
                  onPress={() => setPaymentFilter(mode === 'ALL' ? undefined : mode)}
                >
                  <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                    {mode === 'ALL' ? 'All Modes' : mode}
                  </Text>
                </TouchableOpacity>
              );
            })}
            {(['ACTIVE', 'CANCELLED', ...(canVerifySales ? (['UNVERIFIED'] as const) : [])] as const).map((st) => {
              const active = statusFilter === st;
              return (
                <TouchableOpacity
                  key={st}
                  style={[styles.filterChip, active && styles.filterChipActive]}
                  onPress={() => setStatusFilter(active ? undefined : st)}
                >
                  <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                    {st === 'ACTIVE' ? 'Active' : st === 'CANCELLED' ? 'Cancelled' : 'Unverified'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={theme.colors.brand.primary} />
          </View>
        ) : bills.length === 0 ? (
          <View style={styles.centerBox}>
            <Text style={styles.emptyText}>No matching bills found.</Text>
          </View>
        ) : (
          <SectionList
            sections={sections}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => <BillRowCard item={item} onPress={handleOpenBill} />}
            renderSectionHeader={({ section }) => (
              <View style={styles.dateSectionHeader}>
                <Text style={styles.dateSectionTitle}>{section.title}</Text>
                <Text style={styles.dateSectionMeta}>
                  {section.data.length} {section.data.length === 1 ? 'bill' : 'bills'} · {formatMoney(section.totalPaise)}
                </Text>
              </View>
            )}
            stickySectionHeadersEnabled={false}
            contentContainerStyle={styles.listContent}
            onEndReached={handleLoadMore}
            onEndReachedThreshold={0.4}
            ListFooterComponent={
              loadingMore ? (
                <ActivityIndicator style={{ marginVertical: 14 }} color={theme.colors.brand.primary} />
              ) : null
            }
          />
        )}

        <ReceiptModal
          visible={!!selectedSaleId}
          saleId={selectedSaleId}
          onClose={() => setSelectedSaleId(null)}
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 0,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  subtitle: {
    fontSize: 12,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  closeBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  filterSection: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  searchInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  chipsScroll: {
    gap: 8,
    paddingRight: 8,
  },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
  },
  filterChipActive: {
    backgroundColor: theme.colors.brand.primary,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  filterChipTextActive: {
    color: '#FFFFFF',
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
    padding: 14,
    gap: 10,
  },
  dateSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 4,
    marginTop: 4,
  },
  dateSectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  dateSectionMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  billCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  billTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  billNoText: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  amountText: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.brand.primary,
  },
  billMidRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  customerText: {
    flex: 1,
    fontSize: 13,
    color: theme.colors.text.secondary,
    marginRight: 8,
  },
  modeText: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.muted,
  },
  billBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
  dateText: {
    fontSize: 11,
    color: theme.colors.text.muted,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 6,
  },
  chip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  chipPending: {
    backgroundColor: '#FEF3C7',
  },
  chipVerified: {
    backgroundColor: '#FFEDD5',
  },
  chipVoided: {
    backgroundColor: '#FEE2E2',
  },
  chipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  chipTextPending: {
    color: '#D97706',
  },
  chipTextVerified: {
    color: '#EA580C',
  },
  chipTextVoided: {
    color: '#DC2626',
  },
  noteBox: {
    marginTop: 8,
    padding: 8,
    backgroundColor: '#FEF2F2',
    borderRadius: 6,
  },
  noteText: {
    fontSize: 12,
    color: '#DC2626',
  },
});
