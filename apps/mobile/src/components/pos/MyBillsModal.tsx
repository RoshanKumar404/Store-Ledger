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
  Alert,
} from 'react-native';
import { formatMoney, formatDateTimeIst, getIstDayStart } from '@kirana/shared';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { useSessionStore } from '../../store/session.store';
import { useCan } from '../../hooks/useCan';
import { runSyncCycle } from '../../services/sync.service';
import { ReceiptModal } from './ReceiptModal';
import { EditBillModal } from './EditBillModal';
import type { BillsListRow } from '../../db/repositories/interfaces/sale.interface';

interface MyBillsModalProps {
  visible: boolean;
  onClose: () => void;
  dayFilter?: { startMs: number; endMs: number; label: string } | null;
}

const PAGE_SIZE = 30;

function StatusChip({
  decision,
  flagCount,
  isOwnerSelfBill,
  reviewNote,
}: {
  decision: string | null;
  flagCount: number;
  isOwnerSelfBill?: boolean;
  reviewNote?: string | null;
}) {
  if (decision === 'VERIFIED') {
    const label = reviewNote === 'Edited & Verified' ? 'Edited & Verified' : 'Verified';
    return (
      <View style={[styles.chip, styles.chipVerified]}>
        <Text style={[styles.chipText, styles.chipTextVerified]}>{label}</Text>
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
  if (isOwnerSelfBill) {
    return (
      <View style={[styles.chip, styles.chipVerified]}>
        <Text style={[styles.chipText, styles.chipTextVerified]}>Owner Bill</Text>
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
  isOwnerSelfBill,
  canVerify,
  canEdit,
  busy,
  onPress,
  onEdit,
  onVerify,
  onVoid,
}: {
  item: BillsListRow;
  isOwnerSelfBill?: boolean;
  canVerify?: boolean;
  canEdit?: boolean;
  busy?: boolean;
  onPress: (id: string) => void;
  onEdit: (id: string) => void;
  onVerify: (id: string) => void;
  onVoid: (id: string) => void;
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
          {!isOwnerSelfBill && item.created_by_name ? ` · By ${item.created_by_name}` : ''}
        </Text>
        <Text style={styles.modeText}>{item.payment}</Text>
      </View>
      <View style={styles.billBottomRow}>
        <Text style={styles.dateText}>{formatDateTimeIst(item.sold_at)}</Text>
        <StatusChip
          decision={item.decision}
          flagCount={item.flag_count}
          isOwnerSelfBill={isOwnerSelfBill}
          reviewNote={item.review_note}
        />
      </View>
      {item.decision === 'VOIDED' && item.review_note ? (
        <View style={styles.noteBox}>
          <Text style={styles.noteText}>Reason: {item.review_note}</Text>
        </View>
      ) : null}
      {canVerify || canEdit ? (
        <View style={styles.cardActionRow}>
          {canEdit ? (
            <TouchableOpacity
              style={[styles.cardActionBtn, styles.editActionBtn]}
              onPress={() => onEdit(item.id)}
              disabled={busy}
            >
              <Text style={styles.editActionText}>Edit Bill</Text>
            </TouchableOpacity>
          ) : null}
          {canVerify ? (
            <>
              <TouchableOpacity
                style={[styles.cardActionBtn, styles.verifyActionBtn]}
                onPress={() => onVerify(item.id)}
                disabled={busy}
              >
                <Text style={styles.verifyActionText}>Verify</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.cardActionBtn, styles.voidActionBtn]}
                onPress={() => onVoid(item.id)}
                disabled={busy}
              >
                <Text style={styles.voidActionText}>Cancel</Text>
              </TouchableOpacity>
            </>
          ) : null}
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
  const [billTab, setBillTab] = useState<string>('OWNER');
  const [salesmanTabs, setSalesmanTabs] = useState<Array<{ id: string; name: string }>>([]);
  const [paymentFilter, setPaymentFilter] = useState<'CASH' | 'UPI' | 'CREDIT' | undefined>();
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'CANCELLED' | 'UNVERIFIED' | undefined>();
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const [editingSaleId, setEditingSaleId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [voidSaleId, setVoidSaleId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');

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
          createdBy:
            !canVerifySales || billTab === 'OWNER'
              ? user.id
              : billTab !== 'ALL_SALESMEN'
                ? billTab
                : undefined,
          excludeCreatedBy:
            canVerifySales && billTab === 'ALL_SALESMEN' ? user.id : undefined,
          excludeEditedAndVerified: canVerifySales && billTab === 'OWNER',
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
    [user?.id, canVerifySales, billTab, search, paymentFilter, statusFilter, dayFilter?.startMs, dayFilter?.endMs],
  );

  useEffect(() => {
    if (!visible) return;
    if (canVerifySales && user?.id) {
      getDatabase()
        .then((db) => db.sales.getDistinctBillSellers(user.id))
        .then(setSalesmanTabs)
        .catch(() => {});
    }
    const t = setTimeout(() => {
      fetchPage(null, false);
    }, 150);
    return () => clearTimeout(t);
  }, [visible, fetchPage, canVerifySales, user?.id]);

  const handleLoadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore || bills.length === 0) return;
    const last = bills[bills.length - 1]!;
    fetchPage({ soldAt: last.sold_at, id: last.id }, true);
  }, [loading, loadingMore, hasMore, bills, fetchPage]);

  const handleOpenBill = useCallback((id: string) => {
    setSelectedSaleId(id);
  }, []);

  const handleVerifyBill = useCallback(
    async (saleId: string) => {
      if (!user?.id || actionBusy) return;
      setActionBusy(true);
      try {
        const db = await getDatabase();
        await db.sales.verifySales([saleId], user.id);
        await fetchPage(null, false);
        runSyncCycle().catch(() => {});
      } catch (err: any) {
        Alert.alert('Verify Failed', err?.message || 'Unable to verify bill.');
      } finally {
        setActionBusy(false);
      }
    },
    [user?.id, actionBusy, fetchPage],
  );

  const handleConfirmVoid = useCallback(async () => {
    if (!voidSaleId || !user?.id || actionBusy) return;
    const note = voidReason.trim();
    if (!note) {
      Alert.alert('Required', 'Please enter a reason to cancel this bill.');
      return;
    }
    setActionBusy(true);
    try {
      const db = await getDatabase();
      await db.sales.voidSale(voidSaleId, user.id, note);
      setVoidSaleId(null);
      setVoidReason('');
      await fetchPage(null, false);
      runSyncCycle().catch(() => {});
    } catch (err: any) {
      Alert.alert('Cancel Failed', err?.message || 'Unable to cancel bill.');
    } finally {
      setActionBusy(false);
    }
  }, [voidSaleId, voidReason, user?.id, actionBusy, fetchPage]);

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

        {canVerifySales ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.billTabsScroll}
            contentContainerStyle={styles.billTabsRow}
          >
            <TouchableOpacity
              style={[styles.billTabBtn, billTab === 'OWNER' && styles.billTabBtnActive]}
              onPress={() => setBillTab('OWNER')}
            >
              <Text style={[styles.billTabText, billTab === 'OWNER' && styles.billTabTextActive]}>
                Owner Bills
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.billTabBtn, billTab === 'ALL_SALESMEN' && styles.billTabBtnActive]}
              onPress={() => setBillTab('ALL_SALESMEN')}
            >
              <Text style={[styles.billTabText, billTab === 'ALL_SALESMEN' && styles.billTabTextActive]}>
                All Salesmen
              </Text>
            </TouchableOpacity>
            {salesmanTabs.map((sm) => {
              const active = billTab === sm.id;
              return (
                <TouchableOpacity
                  key={sm.id}
                  style={[styles.billTabBtn, active && styles.billTabBtnActive]}
                  onPress={() => setBillTab(sm.id)}
                >
                  <Text style={[styles.billTabText, active && styles.billTabTextActive]} numberOfLines={1}>
                    {sm.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        ) : null}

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
            renderItem={({ item }) => {
              const isOwnerSelf =
                canVerifySales &&
                (item.created_by === user?.id ||
                  item.created_by === 'owner' ||
                  item.created_by_role === 'OWNER') &&
                item.review_note !== 'Edited & Verified';
              const canVerifyItem =
                canVerifySales && !isOwnerSelf && item.decision !== 'VERIFIED' && item.decision !== 'VOIDED';
              const canEditItem =
                canVerifySales && !isOwnerSelf && item.decision !== 'VERIFIED' && item.decision !== 'VOIDED';
              return (
                <BillRowCard
                  item={item}
                  isOwnerSelfBill={isOwnerSelf}
                  canVerify={canVerifyItem}
                  canEdit={canEditItem}
                  busy={actionBusy}
                  onPress={handleOpenBill}
                  onEdit={(id) => setEditingSaleId(id)}
                  onVerify={handleVerifyBill}
                  onVoid={(id) => {
                    setVoidReason('');
                    setVoidSaleId(id);
                  }}
                />
              );
            }}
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

        <EditBillModal
          visible={!!editingSaleId}
          saleId={editingSaleId}
          onClose={() => setEditingSaleId(null)}
          onSaved={() => {
            setEditingSaleId(null);
            fetchPage(null, false);
          }}
        />

        <Modal
          visible={!!voidSaleId}
          transparent
          animationType="fade"
          onRequestClose={() => setVoidSaleId(null)}
        >
          <View style={styles.voidOverlay}>
            <View style={styles.voidCard}>
              <Text style={styles.voidTitle}>Cancel Bill</Text>
              <Text style={styles.voidSub}>Enter a reason for cancelling this salesman bill:</Text>
              <TextInput
                style={styles.voidInput}
                placeholder="Reason (e.g. Wrong quantity or item)"
                placeholderTextColor={theme.colors.text.muted}
                value={voidReason}
                onChangeText={setVoidReason}
                multiline
              />
              <View style={styles.voidBtnsRow}>
                <TouchableOpacity
                  style={styles.voidCancelBtn}
                  onPress={() => setVoidSaleId(null)}
                  disabled={actionBusy}
                >
                  <Text style={styles.voidCancelText}>Back</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.voidConfirmBtn}
                  onPress={handleConfirmVoid}
                  disabled={actionBusy}
                >
                  <Text style={styles.voidConfirmText}>
                    {actionBusy ? 'Cancelling...' : 'Confirm Cancel'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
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
  billTabsScroll: {
    height: 44,
    minHeight: 44,
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  billTabsRow: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 6,
  },
  billTabBtn: {
    height: 44,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  billTabBtnActive: {
    borderBottomColor: theme.colors.brand.primary,
  },
  billTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  billTabTextActive: {
    color: theme.colors.brand.primaryDark,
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
  cardActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  cardActionBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  editActionBtn: {
    backgroundColor: '#EEF2FF',
  },
  editActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.brand.primaryDark,
  },
  verifyActionBtn: {
    backgroundColor: '#DCFCE7',
  },
  verifyActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  voidActionBtn: {
    backgroundColor: '#FEE2E2',
  },
  voidActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B91C1C',
  },
  voidOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: 20,
  },
  voidCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
  },
  voidTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  voidSub: {
    fontSize: 13,
    color: theme.colors.text.secondary,
    marginTop: 4,
    marginBottom: 10,
  },
  voidInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 10,
    minHeight: 72,
    textAlignVertical: 'top',
    fontSize: 14,
    color: theme.colors.text.primary,
    marginBottom: 12,
  },
  voidBtnsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  voidCancelBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  voidCancelText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  voidConfirmBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#DC2626',
    alignItems: 'center',
  },
  voidConfirmText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
