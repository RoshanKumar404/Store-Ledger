import { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  SafeAreaView,
  Platform,
  StatusBar,
  RefreshControl,
} from 'react-native';
import { formatMoney, formatQty, formatDateTimeIst } from '@kirana/shared';
import { theme } from '../theme/tokens';
import { getDatabase } from '../db';
import { LedgerService, type LedgerEntryWithRunningBalance } from '../services/ledger.service';
import { RecordPaymentModal } from '../components/ledger/RecordPaymentModal';
import { ReceiptModal } from '../components/pos/ReceiptModal';
import { useCan } from '../hooks/useCan';
import { useSessionStore } from '../store/session.store';
import type { CustomerWithBalance } from '../db/repositories/interfaces/customer.interface';
import type {
  BillsListRow,
  CustomerPurchaseSummary,
  CustomerTopProductRow,
} from '../db/repositories/interfaces/sale.interface';

interface CustomerLedgerScreenProps {
  customer: CustomerWithBalance;
  onBack: () => void;
  onBalanceUpdated?: (newBalancePaise: number) => void;
}

type DetailTab = 'UDHAAR' | 'BILLS' | 'ITEMS';
const BILLS_PAGE_SIZE = 30;

/**
 * Customer Detail, Purchase History & Udhaar Screen (§FE-09, §FE-45, v3.1 §6.2–§6.3).
 * Owner sees summary, Udhaar ledger, keyset-paged bills, and top 10 items bought.
 * Salesman sees header, last visit only, and his own bills (zero totals or sums).
 */
export function CustomerLedgerScreen({
  customer: initialCustomer,
  onBack,
  onBalanceUpdated,
}: CustomerLedgerScreenProps) {
  const canViewReports = useCan('view_reports');
  const user = useSessionStore((state) => state.user);

  const [customer, setCustomer] = useState<CustomerWithBalance>(initialCustomer);
  const [activeTab, setActiveTab] = useState<DetailTab>(canViewReports ? 'UDHAAR' : 'BILLS');
  const [entries, setEntries] = useState<LedgerEntryWithRunningBalance[]>([]);
  const [summary, setSummary] = useState<CustomerPurchaseSummary | null>(null);
  const [topProducts, setTopProducts] = useState<CustomerTopProductRow[]>([]);
  const [bills, setBills] = useState<BillsListRow[]>([]);
  const [hasMoreBills, setHasMoreBills] = useState(false);
  const [loadingMoreBills, setLoadingMoreBills] = useState(false);
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [paymentModalVisible, setPaymentModalVisible] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const db = await getDatabase();
      const ledgerService = new LedgerService(db);

      const [purchaseSummary, billPage] = await Promise.all([
        db.sales.getCustomerPurchaseSummary(customer.id, canViewReports ? undefined : user?.id),
        db.sales.queryBillsPage({
          customerId: customer.id,
          createdBy: canViewReports ? undefined : user?.id,
          includeFlagCount: canViewReports,
          limit: BILLS_PAGE_SIZE,
        }),
      ]);

      setSummary(purchaseSummary);
      setBills(billPage);
      setHasMoreBills(billPage.length === BILLS_PAGE_SIZE);

      if (canViewReports) {
        const [updatedBalance, ledgerEntries, products] = await Promise.all([
          ledgerService.getCustomerBalancePaise(customer.id),
          ledgerService.getCustomerLedgerWithRunningBalance(customer.id),
          db.sales.getCustomerTopProducts(customer.id, 10),
        ]);
        setCustomer((prev) => ({ ...prev, owed_paise: updatedBalance }));
        setEntries(ledgerEntries);
        setTopProducts(products);
        onBalanceUpdated?.(updatedBalance);
      }
    } catch {
      // Handled silently
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, [customer.id, canViewReports, user?.id, onBalanceUpdated]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await loadAll();
  }, [loadAll]);

  const handleLoadMoreBills = useCallback(async () => {
    if (loading || loadingMoreBills || !hasMoreBills || bills.length === 0) return;
    setLoadingMoreBills(true);
    try {
      const db = await getDatabase();
      const last = bills[bills.length - 1]!;
      const next = await db.sales.queryBillsPage({
        customerId: customer.id,
        createdBy: canViewReports ? undefined : user?.id,
        includeFlagCount: canViewReports,
        cursor: { soldAt: last.sold_at, id: last.id },
        limit: BILLS_PAGE_SIZE,
      });
      setBills((prev) => [...prev, ...next]);
      setHasMoreBills(next.length === BILLS_PAGE_SIZE);
    } finally {
      setLoadingMoreBills(false);
    }
  }, [loading, loadingMoreBills, hasMoreBills, bills, customer.id, canViewReports, user?.id]);

  const handlePaymentSuccess = useCallback(
    (newBalancePaise: number) => {
      setCustomer((prev) => ({ ...prev, owed_paise: newBalancePaise }));
      loadAll();
    },
    [loadAll],
  );

  const isOwing = customer.owed_paise > 0;
  const lastVisitText = summary?.last_at ? formatDateTimeIst(summary.last_at) : 'No visits yet';

  const renderLedgerItem = useCallback(
    ({ item }: { item: LedgerEntryWithRunningBalance }) => {
      const isCredit = item.delta_paise > 0;
      return (
        <View style={styles.entryCard}>
          <View style={styles.entryLeft}>
            <View
              style={[
                styles.reasonBadge,
                item.reason === 'PAYMENT'
                  ? styles.reasonBadgePayment
                  : item.reason === 'CREDIT_SALE'
                    ? styles.reasonBadgeSale
                    : styles.reasonBadgeOpening,
              ]}
            >
              <Text
                style={[
                  styles.reasonBadgeText,
                  item.reason === 'PAYMENT'
                    ? styles.reasonTextPayment
                    : item.reason === 'CREDIT_SALE'
                      ? styles.reasonTextSale
                      : styles.reasonTextOpening,
                ]}
              >
                {item.reason === 'PAYMENT'
                  ? 'Payment Received'
                  : item.reason === 'CREDIT_SALE'
                    ? 'Credit Sale'
                    : item.reason === 'OPENING'
                      ? 'Opening Debt'
                      : 'Settlement'}
              </Text>
            </View>
            <Text style={styles.entryTimestamp}>{formatDateTimeIst(item.at)}</Text>
            {item.ref_id ? (
              <Text style={styles.entryRef} numberOfLines={1}>
                Ref: {item.ref_id}
              </Text>
            ) : null}
          </View>

          <View style={styles.entryRight}>
            <Text style={[styles.entryDelta, isCredit ? styles.entryDeltaDebit : styles.entryDeltaCredit]}>
              {isCredit ? `+${formatMoney(item.delta_paise)}` : `-${formatMoney(Math.abs(item.delta_paise))}`}
            </Text>
            <Text style={styles.runningBalanceText}>Bal: {formatMoney(item.runningBalancePaise)}</Text>
          </View>
        </View>
      );
    },
    [],
  );

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header Bar */}
      <View style={styles.headerBar}>
        <TouchableOpacity
          onPress={onBack}
          style={styles.backButton}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Text style={styles.backButtonText}>‹ Back</Text>
        </TouchableOpacity>

        <View style={styles.headerTitleGroup}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {customer.name}
          </Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            {customer.phone || 'No phone'}
            {customer.customer_no ? ` · ${customer.customer_no}` : ''}
          </Text>
        </View>

        {canViewReports ? (
          <TouchableOpacity
            style={styles.recordPaymentBtnSmall}
            onPress={() => setPaymentModalVisible(true)}
            activeOpacity={0.85}
          >
            <Text style={styles.recordPaymentBtnSmallText}>Receive</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Role-aware Summary (§6.2) */}
      {canViewReports ? (
        <View style={[styles.balanceCard, isOwing ? styles.balanceCardOwing : styles.balanceCardSettled]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.balanceLabel, isOwing ? styles.balanceLabelOwing : styles.balanceLabelSettled]}>
              {isOwing ? 'OUTSTANDING UDHAAR' : 'UDHAAR SETTLED'}
            </Text>
            <Text style={[styles.balanceAmount, isOwing ? styles.balanceAmountOwing : styles.balanceAmountSettled]}>
              {formatMoney(customer.owed_paise)}
            </Text>
            <Text style={styles.summaryMetaText}>
              {summary?.bills ?? 0} bills · Lifetime {formatMoney(summary?.total_paise ?? 0)} · Avg{' '}
              {formatMoney(summary?.avg_bill_paise ?? 0)}
            </Text>
            <Text style={styles.summaryMetaText}>Last visit: {lastVisitText}</Text>
          </View>

          <TouchableOpacity
            style={[styles.recordPaymentActionBtn, !isOwing && styles.recordPaymentActionBtnSettled]}
            onPress={() => setPaymentModalVisible(true)}
            activeOpacity={0.88}
          >
            <Text style={styles.recordPaymentActionBtnText}>Receive</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.salesmanVisitCard}>
          <Text style={styles.salesmanVisitLabel}>LAST VISIT</Text>
          <Text style={styles.salesmanVisitValue}>{lastVisitText}</Text>
        </View>
      )}

      {/* Tabs */}
      {canViewReports ? (
        <View style={styles.tabsRow}>
          {(['UDHAAR', 'BILLS', 'ITEMS'] as const).map((tab) => {
            const active = activeTab === tab;
            return (
              <TouchableOpacity
                key={tab}
                style={[styles.tabPill, active && styles.tabPillActive]}
                onPress={() => setActiveTab(tab)}
              >
                <Text style={[styles.tabPillText, active && styles.tabPillTextActive]}>
                  {tab === 'UDHAAR' ? 'Udhaar' : tab === 'BILLS' ? 'Bills' : 'Items Bought'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={theme.colors.brand.primary} />
        </View>
      ) : activeTab === 'UDHAAR' && canViewReports ? (
        <FlatList
          data={entries}
          keyExtractor={(item) => item.id}
          renderItem={renderLedgerItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              colors={[theme.colors.brand.primary]}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyTitle}>No Transactions Recorded</Text>
              <Text style={styles.emptySubtitle}>
                Credit sales and payments for {customer.name} will appear here.
              </Text>
            </View>
          }
        />
      ) : activeTab === 'ITEMS' && canViewReports ? (
        <FlatList
          data={topProducts}
          keyExtractor={(item) => item.product_id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item, index }) => (
            <View style={styles.entryCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.billNoText}>
                  #{index + 1} · {item.name}
                </Text>
              </View>
              <Text style={styles.topQtyText}>{formatQty(item.qty_milli, item.unit)}</Text>
            </View>
          )}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyTitle}>No Items Purchased Yet</Text>
              <Text style={styles.emptySubtitle}>Top items bought by {customer.name} will appear here.</Text>
            </View>
          }
        />
      ) : (
        <FlatList
          data={bills}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          onEndReached={handleLoadMoreBills}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            loadingMoreBills ? (
              <ActivityIndicator style={{ marginVertical: 12 }} color={theme.colors.brand.primary} />
            ) : null
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.entryCard}
              onPress={() => setSelectedSaleId(item.id)}
              activeOpacity={0.75}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.billNoText}>
                  {item.bill_no || `#${item.id.slice(0, 8).toUpperCase()}`}
                </Text>
                <Text style={styles.entryTimestamp}>
                  {formatDateTimeIst(item.sold_at)} · {item.payment}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.billAmountText}>{formatMoney(item.total_paise)}</Text>
                {item.decision === 'VOIDED' ? (
                  <Text style={styles.voidedTag}>Cancelled</Text>
                ) : null}
              </View>
            </TouchableOpacity>
          )}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyTitle}>No Bills Found</Text>
              <Text style={styles.emptySubtitle}>Bills for {customer.name} will appear here.</Text>
            </View>
          }
        />
      )}

      {canViewReports ? (
        <RecordPaymentModal
          visible={paymentModalVisible}
          customer={customer}
          onClose={() => setPaymentModalVisible(false)}
          onSuccess={handlePaymentSuccess}
        />
      ) : null}

      <ReceiptModal
        visible={!!selectedSaleId}
        saleId={selectedSaleId}
        onClose={() => setSelectedSaleId(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.lg,
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 24) + 12 : 16,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border.subtle,
  },
  backButton: {
    paddingVertical: 4,
    paddingRight: 10,
  },
  backButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: theme.colors.brand.primary,
  },
  headerTitleGroup: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  headerSubtitle: {
    fontSize: 12,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  recordPaymentBtnSmall: {
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },
  recordPaymentBtnSmallText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  balanceCard: {
    margin: theme.spacing.md,
    padding: theme.spacing.md,
    borderRadius: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
  },
  balanceCardOwing: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  balanceCardSettled: {
    backgroundColor: '#EFE9DF',
    borderColor: '#FDBA74',
  },
  balanceLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 4,
  },
  balanceLabelOwing: {
    color: '#B45309',
  },
  balanceLabelSettled: {
    color: '#9A3412',
  },
  balanceAmount: {
    fontSize: 24,
    fontWeight: '800',
  },
  balanceAmountOwing: {
    color: '#B91C1C',
  },
  balanceAmountSettled: {
    color: '#9A3412',
  },
  summaryMetaText: {
    fontSize: 11,
    color: theme.colors.text.secondary,
    marginTop: 3,
  },
  recordPaymentActionBtn: {
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    marginLeft: 10,
  },
  recordPaymentActionBtnSettled: {
    backgroundColor: '#C2410C',
  },
  recordPaymentActionBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  salesmanVisitCard: {
    margin: theme.spacing.md,
    padding: 14,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  salesmanVisitLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.muted,
    letterSpacing: 0.6,
  },
  salesmanVisitValue: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginTop: 4,
  },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: theme.spacing.md,
    gap: 8,
    marginBottom: 8,
  },
  tabPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  tabPillActive: {
    backgroundColor: theme.colors.brand.primary,
  },
  tabPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.text.secondary,
  },
  tabPillTextActive: {
    color: '#FFFFFF',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    paddingHorizontal: theme.spacing.md,
    paddingBottom: 100,
  },
  entryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
  },
  entryLeft: {
    flex: 1,
    paddingRight: 12,
  },
  reasonBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginBottom: 6,
  },
  reasonBadgePayment: {
    backgroundColor: '#EFE9DF',
  },
  reasonBadgeSale: {
    backgroundColor: '#FEF2F2',
  },
  reasonBadgeOpening: {
    backgroundColor: '#FFFBEB',
  },
  reasonBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  reasonTextPayment: {
    color: '#C2410C',
  },
  reasonTextSale: {
    color: '#DC2626',
  },
  reasonTextOpening: {
    color: '#D97706',
  },
  entryTimestamp: {
    fontSize: 12,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  entryRef: {
    fontSize: 11,
    color: theme.colors.text.secondary,
    marginTop: 2,
    fontStyle: 'italic',
  },
  entryRight: {
    alignItems: 'flex-end',
  },
  entryDelta: {
    fontSize: 15,
    fontWeight: '700',
  },
  entryDeltaDebit: {
    color: '#DC2626',
  },
  entryDeltaCredit: {
    color: '#C2410C',
  },
  runningBalanceText: {
    fontSize: 11,
    color: theme.colors.text.muted,
    marginTop: 3,
  },
  billNoText: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  billAmountText: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.brand.primary,
  },
  voidedTag: {
    fontSize: 11,
    fontWeight: '700',
    color: '#DC2626',
    marginTop: 2,
  },
  topQtyText: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.brand.primary,
  },
  emptyContainer: {
    paddingTop: 48,
    paddingHorizontal: 32,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: theme.colors.text.secondary,
    textAlign: 'center',
    lineHeight: 19,
  },
});
