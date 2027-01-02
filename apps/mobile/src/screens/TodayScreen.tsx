import { useState, useEffect, useCallback, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  SafeAreaView,
  Platform,
  StatusBar,
  ActivityIndicator,
  Animated,
  Easing,
  Modal,
  FlatList,
  TextInput,
  Alert,
} from 'react-native';
import { theme } from '../theme/tokens';
import { formatMixedStock, getIstDayStart, getIstDayEnd } from '@kirana/shared';
import { getDatabase } from '../db';
import {
  TodayService,
  type TodaySummary,
  type MonthlyUdhaarSummary,
  type DayCollectionSummary,
} from '../services/today.service';
import { StockRequestService } from '../services/stock-request.service';
import { runSyncCycle, subscribeToSyncUpdates } from '../services/sync.service';
import { StockSheetModal } from '../components/products/StockSheetModal';
import { StockRequestsModal } from '../components/products/StockRequestsModal';
import { CashCloseModal } from '../components/pos/CashCloseModal';
import { MyBillsModal } from '../components/pos/MyBillsModal';
import { SyncHealthModal } from '../components/settings/SyncHealthModal';
import { OwnerReviewInboxScreen } from './OwnerReviewInboxScreen';
import { useSessionStore } from '../store/session.store';
import { useCan } from '../hooks/useCan';
import { SalesMonthlyGraph } from '../components/analytics/SalesMonthlyGraph';
import { JellyButton, TactilePressable } from '../components/common/TactilePressable';
import type { ProductWithStock } from '../db/repositories/interfaces/product.interface';
import type { PurchasedItemDetail } from '../db/repositories/interfaces/stock-purchase.interface';

interface TodayScreenProps {
  refreshToken?: number;
  onOpenSell?: () => void;
  onOpenCatalog?: () => void;
  onOpenCustomers?: () => void;
  onOpenAccount?: () => void;
}

export function TodayScreen({
  refreshToken,
  onOpenSell,
  onOpenCatalog,
  onOpenCustomers,
  onOpenAccount,
}: TodayScreenProps) {
  const [summary, setSummary] = useState<TodaySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [stockModalProduct, setStockModalProduct] = useState<ProductWithStock | null>(null);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [pendingReviewsCount, setPendingReviewsCount] = useState(0);
  const [showRequestsModal, setShowRequestsModal] = useState(false);
  const [showReviewInbox, setShowReviewInbox] = useState(false);
  const [showSyncHealth, setShowSyncHealth] = useState(false);
  const [graphRefreshTick, setGraphRefreshTick] = useState(0);
  const [udhaarYear, setUdhaarYear] = useState(() => new Date().getFullYear());
  const [udhaarMonth, setUdhaarMonth] = useState(() => new Date().getMonth() + 1);
  const [monthlyUdhaar, setMonthlyUdhaar] = useState<MonthlyUdhaarSummary | null>(null);
  const [showCashClose, setShowCashClose] = useState(false);
  const [boughtModalTitle, setBoughtModalTitle] = useState<string | null>(null);
  const [boughtItems, setBoughtItems] = useState<PurchasedItemDetail[]>([]);
  const [selectedDateMs, setSelectedDateMs] = useState<number>(() => Date.now());
  const [dayCollections, setDayCollections] = useState<DayCollectionSummary[]>([]);
  const [dayBillsFilter, setDayBillsFilter] = useState<{
    startMs: number;
    endMs: number;
    label: string;
  } | null>(null);
  const [datePickerVisible, setDatePickerVisible] = useState(false);
  const [pickDay, setPickDay] = useState('');
  const [pickMonth, setPickMonth] = useState('');
  const [pickYear, setPickYear] = useState('');

  const handleOpenDatePicker = useCallback(() => {
    const ist = new Date(selectedDateMs + 19_800_000);
    setPickDay(String(ist.getUTCDate()).padStart(2, '0'));
    setPickMonth(String(ist.getUTCMonth() + 1).padStart(2, '0'));
    setPickYear(String(ist.getUTCFullYear()));
    setDatePickerVisible(true);
  }, [selectedDateMs]);

  const handleApplyPickedDate = useCallback(
    (openBills: boolean) => {
      const d = parseInt(pickDay, 10);
      const m = parseInt(pickMonth, 10);
      const y = parseInt(pickYear, 10);
      if (!Number.isFinite(d) || !Number.isFinite(m) || !Number.isFinite(y) || d < 1 || d > 31 || m < 1 || m > 12 || y < 2020 || y > 2100) {
        Alert.alert('Invalid Date', 'Please enter a valid DD, MM, and YYYY.');
        return;
      }
      const probe = new Date(Date.UTC(y, m - 1, d, 6, 30, 0));
      if (probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
        Alert.alert('Invalid Date', 'That calendar date does not exist.');
        return;
      }
      const ms = probe.getTime();
      setSelectedDateMs(ms);
      setDatePickerVisible(false);
      if (openBills) {
        const label = probe.toLocaleDateString('en-IN', {
          timeZone: 'UTC',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
        setDayBillsFilter({
          startMs: getIstDayStart(ms),
          endMs: getIstDayEnd(ms),
          label,
        });
      }
    },
    [pickDay, pickMonth, pickYear],
  );

  const isSelectedToday = getIstDayStart(selectedDateMs) === getIstDayStart(Date.now());

  const handleOpenBoughtList = useCallback(
    async (scope: 'DAY' | 'MONTH') => {
      try {
        const db = await getDatabase();
        const now = Date.now();
        const start =
          scope === 'DAY'
            ? summary?.startOfDayMs ?? now
            : Date.UTC(new Date(now + 19_800_000).getUTCFullYear(), new Date(now + 19_800_000).getUTCMonth(), 1, 0, 0, 0) - 19_800_000;
        const end = scope === 'DAY' ? summary?.endOfDayMs ?? now : now;
        const rows = await db.stockPurchases.listPurchasedItemsBetween(start, end);
        setBoughtItems(rows);
        const dayTitle = isSelectedToday ? 'Items Bought Today' : `Items Bought · ${summary?.dateFormatted ?? ''}`;
        setBoughtModalTitle(scope === 'DAY' ? dayTitle : 'Items Bought This Month');
      } catch {
        setBoughtItems([]);
        const dayTitle = isSelectedToday ? 'Items Bought Today' : `Items Bought · ${summary?.dateFormatted ?? ''}`;
        setBoughtModalTitle(scope === 'DAY' ? dayTitle : 'Items Bought This Month');
      }
    },
    [summary?.startOfDayMs, summary?.endOfDayMs, summary?.dateFormatted, isSelectedToday],
  );

  const shop = useSessionStore((state) => state.shop);
  const canApproveStock = useCan('approve_stock');
  const canViewReports = useCan('view_reports');
  const syncStatus = useSessionStore((state) => state.syncStatus);
  const pendingOpsCount = useSessionStore((state) => state.pendingOpsCount);

  const loadSummary = useCallback(async () => {
    try {
      const db = await getDatabase();
      const todayService = new TodayService(db);
      const reqService = new StockRequestService(db);
      const ownerId = useSessionStore.getState().user?.id || 'owner';
      const [data, pendingReqs, monthUdhaar, recentDays, pendingSales, pendingExpenses] = await Promise.all([
        todayService.getTodaySummary(selectedDateMs),
        reqService.getPendingCount(),
        todayService.getMonthlyUdhaarSummary(udhaarYear, udhaarMonth),
        todayService.getRecentDayCollections(7),
        db.sales.getPendingReviews(ownerId, 50),
        db.expenses.getPendingReviews(30),
      ]);
      setSummary(data);
      setPendingRequestsCount(pendingReqs);
      setPendingReviewsCount(pendingSales.length + pendingExpenses.length);
      setMonthlyUdhaar(monthUdhaar);
      setDayCollections(recentDays);
      setGraphRefreshTick((t) => t + 1);
    } catch {
      // Handled silently
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, [udhaarYear, udhaarMonth, selectedDateMs]);

  useEffect(() => {
    loadSummary();
    const unsub = subscribeToSyncUpdates(() => {
      loadSummary();
    });
    return unsub;
  }, [loadSummary, refreshToken]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await runSyncCycle().catch(() => {});
    await loadSummary();
  }, [loadSummary]);

  const shopName = shop?.name || 'Kirana Store';
  const initial = shopName.charAt(0).toUpperCase() || 'K';

  const totalSalesRupees = summary ? (summary.salesTotalPaise / 100).toFixed(2) : '0.00';
  const cashRupees = summary ? (summary.cashSalesPaise / 100).toFixed(2) : '0.00';
  const upiRupees = summary ? (summary.upiSalesPaise / 100).toFixed(2) : '0.00';
  const creditRupees = summary ? (summary.creditSalesPaise / 100).toFixed(2) : '0.00';
  const paymentsRupees = summary ? (summary.paymentsReceivedPaise / 100).toFixed(2) : '0.00';
  const expensesRupees = summary ? (summary.expensesTotalPaise / 100).toFixed(2) : '0.00';
  const monthlyExpensesRupees = summary ? (summary.monthlyExpensesPaise / 100).toFixed(2) : '0.00';
  const dailyItemsBought = summary?.dailyItemsBoughtCount ?? 0;
  const dailyPurchasesRupees = summary ? (summary.dailyPurchasesPaise / 100).toFixed(2) : '0.00';
  const monthlyItemsBought = summary?.monthlyItemsBoughtCount ?? 0;
  const monthlyPurchasesRupees = summary ? (summary.monthlyPurchasesPaise / 100).toFixed(2) : '0.00';

  const inboxAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (showReviewInbox) {
      inboxAnim.setValue(0.85);
      Animated.timing(inboxAnim, {
        toValue: 1,
        duration: 150,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }
  }, [showReviewInbox, inboxAnim]);

  if (showReviewInbox) {
    return (
      <Animated.View style={{ flex: 1, opacity: inboxAnim }}>
        <OwnerReviewInboxScreen
          onBack={() => {
            setShowReviewInbox(false);
            loadSummary();
          }}
        />
      </Animated.View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header */}
      <View style={styles.headerBar}>
        <View style={styles.headerLeft}>
          <TactilePressable
            style={styles.avatarPill}
            onPress={onOpenAccount}
            accessibilityLabel="Open shop account and settings"
          >
            <Text style={styles.avatarText}>{initial}</Text>
          </TactilePressable>
          <View style={styles.headerTextCol}>
            <Text style={styles.shopTitle} numberOfLines={1}>
              {shopName}
            </Text>
            <Text style={styles.dateSubtitle} numberOfLines={1}>
              {summary?.dateFormatted || 'Today'} · IST
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          {canViewReports ? (
            <TouchableOpacity
              style={styles.headerActionPill}
              onPress={() => setShowReviewInbox(true)}
              activeOpacity={0.75}
              accessibilityLabel="Open sales and expense verification"
            >
              <Text style={styles.headerActionPillText}>
                {pendingReviewsCount > 0 ? `Verify (${pendingReviewsCount})` : 'Verify'}
              </Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            style={styles.headerActionPill}
            onPress={() => setShowCashClose(true)}
            activeOpacity={0.75}
          >
            <Text style={styles.headerActionPillText}>Day Close</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.syncStatusBadge}
            onPress={() => setShowSyncHealth(true)}
            activeOpacity={0.75}
            accessibilityLabel="View pending sync queue"
          >
            <View
              style={[
                styles.syncDot,
                syncStatus === 'ALL_SAVED' ? styles.syncDotGreen : styles.syncDotAmber,
              ]}
            />
            <Text style={styles.syncStatusText}>
              {syncStatus === 'SYNCING'
                ? 'Syncing...'
                : syncStatus === 'ALL_SAVED'
                  ? 'Synced'
                  : pendingOpsCount > 0
                    ? `${pendingOpsCount} pending`
                    : 'Offline'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={theme.colors.brand.primary} />
        </View>
      ) : (
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              colors={[theme.colors.brand.primary]}
            />
          }
        >
          {/* Pending Stock Requests Banner */}
          {pendingRequestsCount > 0 && (
            <TouchableOpacity
              style={styles.requestsBanner}
              onPress={() => setShowRequestsModal(true)}
              activeOpacity={0.85}
            >
              <View style={styles.requestsBannerLeft}>
                <View style={styles.requestsDot} />
                <View>
                  <Text style={styles.requestsBannerTitle}>
                    {pendingRequestsCount} Pending Stock Request{pendingRequestsCount === 1 ? '' : 's'}
                  </Text>
                  <Text style={styles.requestsBannerSub}>
                    {canApproveStock
                      ? 'Tap to review & approve staff stock updates'
                      : 'Waiting for owner approval'}
                  </Text>
                </View>
              </View>
              <Text style={styles.requestsBannerAction}>Review</Text>
            </TouchableOpacity>
          )}

          {/* Executive Summary Banner */}
          <View style={styles.heroCard}>
            <View style={styles.heroHeader}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <View style={styles.heroLabelRow}>
                  <Text style={styles.heroLabel}>
                    {isSelectedToday ? "Today's total sales" : summary?.dateFormatted || 'Selected day sales'}
                  </Text>
                  {!isSelectedToday ? (
                    <TouchableOpacity
                      style={styles.backTodayChip}
                      onPress={() => setSelectedDateMs(Date.now())}
                    >
                      <Text style={styles.backTodayText}>Back to Today</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                <Text style={styles.heroAmount}>₹{totalSalesRupees}</Text>
              </View>
              <TouchableOpacity
                style={styles.billCountBadge}
                activeOpacity={0.75}
                onPress={() => {
                  if (!summary) return;
                  setDayBillsFilter({
                    startMs: summary.startOfDayMs,
                    endMs: summary.endOfDayMs,
                    label: isSelectedToday ? 'Today' : summary.dateFormatted,
                  });
                }}
              >
                <Text style={styles.billCountText}>
                  {summary?.salesCount ?? 0} {summary?.salesCount === 1 ? 'bill' : 'bills'} ›
                </Text>
              </TouchableOpacity>
            </View>

            {/* Quick Action to open POS */}
            {onOpenSell ? (
              <JellyButton
                label="New Sale"
                variant="primary"
                onPress={onOpenSell}
                accessibilityLabel="Create new sale"
              />
            ) : null}
          </View>

          {/* Daily Collection Date Cards (7 days + Pick Date) */}
          {dayCollections.length > 0 ? (
            <View style={styles.dayCardsSection}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>Daily collections</Text>
                <TouchableOpacity
                  onPress={handleOpenDatePicker}
                  style={styles.pickDateBtn}
                  activeOpacity={0.75}
                >
                  <Text style={styles.pickDateBtnText}>Pick Date ›</Text>
                </TouchableOpacity>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.dayCardsScroll}
              >
                {dayCollections.map((dc) => {
                  const isActive = getIstDayStart(selectedDateMs) === dc.startOfDayMs;
                  return (
                    <TouchableOpacity
                      key={dc.dateKey}
                      style={[styles.dayCard, isActive && styles.dayCardActive]}
                      activeOpacity={0.8}
                      onPress={() => {
                        setSelectedDateMs(dc.startOfDayMs + 43_200_000);
                        setDayBillsFilter({
                          startMs: dc.startOfDayMs,
                          endMs: dc.endOfDayMs,
                          label: dc.isToday ? `Today (${dc.subLabel})` : dc.subLabel,
                        });
                      }}
                    >
                      <Text style={[styles.dayCardDate, isActive && styles.dayCardDateActive]}>
                        {dc.shortLabel}
                      </Text>
                      <Text style={[styles.dayCardSub, isActive && styles.dayCardSubActive]}>
                        {dc.subLabel}
                      </Text>
                      <Text style={[styles.dayCardAmount, isActive && styles.dayCardAmountActive]}>
                        ₹{(dc.totalPaise / 100).toFixed(0)}
                      </Text>
                      <Text style={[styles.dayCardBills, isActive && styles.dayCardSubActive]}>
                        {dc.billsCount} {dc.billsCount === 1 ? 'bill' : 'bills'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

          {/* Four Executive KPI Cards */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Key metrics</Text>
            {onOpenCustomers ? (
              <TouchableOpacity onPress={onOpenCustomers} accessibilityLabel="Open Udhaar and customer ledger">
                <Text style={styles.viewCatalogLink}>Udhaar Ledger ›</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <View style={styles.gridRow}>
            <View style={styles.metricCard}>
              <Text style={styles.metricLabel}>Cash sales</Text>
              <Text style={styles.metricAmount}>₹{cashRupees}</Text>
              <View style={styles.kpiSubRow}>
                <View style={[styles.statusDot, { backgroundColor: theme.colors.status.inStock }]} />
                <Text style={styles.metricSubPositive}>In register</Text>
              </View>
            </View>

            <View style={styles.metricCard}>
              <Text style={styles.metricLabel}>UPI / Soundbox</Text>
              <Text style={styles.metricAmount}>₹{upiRupees}</Text>
              <View style={styles.kpiSubRow}>
                <View style={[styles.statusDot, { backgroundColor: theme.colors.brand.primary }]} />
                <Text style={styles.metricSubBlue}>Bank transfer</Text>
              </View>
            </View>
          </View>

          <View style={styles.gridRow}>
            <TactilePressable
              deformMode="card"
              containerStyle={{ flex: 1 }}
              style={styles.metricCard}
              onPress={onOpenCustomers}
              accessibilityLabel="View customers for Udhaar given"
            >
              <Text style={styles.metricLabel}>Udhaar given</Text>
              <Text style={styles.metricAmount}>₹{creditRupees}</Text>
              <View style={styles.kpiSubRow}>
                <View style={[styles.statusDot, { backgroundColor: theme.colors.status.lowStock }]} />
                <Text style={styles.metricSubAmber}>View customers</Text>
              </View>
            </TactilePressable>

            <TactilePressable
              deformMode="card"
              containerStyle={{ flex: 1 }}
              style={styles.metricCard}
              onPress={onOpenCustomers}
              accessibilityLabel="View customers for Udhaar collected"
            >
              <Text style={styles.metricLabel}>Udhaar collected</Text>
              <Text style={styles.metricAmount}>₹{paymentsRupees}</Text>
              <View style={styles.kpiSubRow}>
                <View style={[styles.statusDot, { backgroundColor: theme.colors.status.inStock }]} />
                <Text style={styles.metricSubPositive}>Payments received</Text>
              </View>
            </TactilePressable>
          </View>

          <View style={styles.gridRow}>
            <View style={styles.metricCard}>
              <Text style={styles.metricLabel}>{isSelectedToday ? "Today's Expenses" : 'Day Expenses'}</Text>
              <Text style={styles.metricAmount}>₹{expensesRupees}</Text>
              <View style={styles.kpiSubRow}>
                <View style={[styles.statusDot, { backgroundColor: theme.colors.financial.expense }]} />
                <Text style={styles.metricSubAmber}>{isSelectedToday ? 'Shop spend today' : 'Shop spend on day'}</Text>
              </View>
            </View>

            <View style={styles.metricCard}>
              <Text style={styles.metricLabel}>Monthly Expenses</Text>
              <Text style={styles.metricAmount}>₹{monthlyExpensesRupees}</Text>
              <View style={styles.kpiSubRow}>
                <View style={[styles.statusDot, { backgroundColor: theme.colors.financial.expense }]} />
                <Text style={styles.metricSubAmber}>This month total</Text>
              </View>
            </View>
          </View>

          <View style={styles.gridRow}>
            <TactilePressable
              deformMode="card"
              containerStyle={{ flex: 1 }}
              style={styles.metricCard}
              onPress={() => handleOpenBoughtList('DAY')}
              accessibilityLabel="View items bought on selected day"
            >
              <Text style={styles.metricLabel}>{isSelectedToday ? 'Bought Today' : 'Bought (Day)'}</Text>
              <Text style={styles.metricAmount}>₹{dailyPurchasesRupees}</Text>
              <View style={styles.kpiSubRow}>
                <View style={[styles.statusDot, { backgroundColor: theme.colors.brand.accent }]} />
                <Text style={styles.metricSubBlue}>{dailyItemsBought} items · View list</Text>
              </View>
            </TactilePressable>

            <TactilePressable
              deformMode="card"
              containerStyle={{ flex: 1 }}
              style={styles.metricCard}
              onPress={() => handleOpenBoughtList('MONTH')}
              accessibilityLabel="View items bought this month"
            >
              <Text style={styles.metricLabel}>Bought (Month)</Text>
              <Text style={styles.metricAmount}>₹{monthlyPurchasesRupees}</Text>
              <View style={styles.kpiSubRow}>
                <View style={[styles.statusDot, { backgroundColor: theme.colors.brand.accent }]} />
                <Text style={styles.metricSubBlue}>{monthlyItemsBought} items · View list</Text>
              </View>
            </TactilePressable>
          </View>

          {/* Monthly Udhaar Tracker (Stored & Viewed Separately Per Month) */}
          <View style={styles.monthlyUdhaarCard}>
            <View style={styles.monthlyUdhaarHeader}>
              <View>
                <Text style={styles.sectionTitle}>Monthly Udhaar</Text>
                <Text style={styles.monthlyUdhaarSub}>Tracked separately per month</Text>
              </View>
              <View style={styles.monthNavRow}>
                <TouchableOpacity
                  style={styles.monthNavBtn}
                  onPress={() => {
                    if (udhaarMonth === 1) {
                      setUdhaarMonth(12);
                      setUdhaarYear((y) => y - 1);
                    } else {
                      setUdhaarMonth((m) => m - 1);
                    }
                  }}
                >
                  <Text style={styles.monthNavArrow}>‹</Text>
                </TouchableOpacity>
                <Text style={styles.monthNavLabel}>
                  {monthlyUdhaar?.monthName || `${udhaarMonth}/${udhaarYear}`}
                </Text>
                <TouchableOpacity
                  style={styles.monthNavBtn}
                  onPress={() => {
                    const now = new Date();
                    if (udhaarYear === now.getFullYear() && udhaarMonth >= now.getMonth() + 1) return;
                    if (udhaarMonth === 12) {
                      setUdhaarMonth(1);
                      setUdhaarYear((y) => y + 1);
                    } else {
                      setUdhaarMonth((m) => m + 1);
                    }
                  }}
                >
                  <Text style={styles.monthNavArrow}>›</Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.gridRow}>
              <TactilePressable
                deformMode="card"
                containerStyle={{ flex: 1 }}
                style={styles.metricCard}
                onPress={onOpenCustomers}
              >
                <Text style={styles.metricLabel}>Month Udhaar Given</Text>
                <Text style={styles.metricAmount}>
                  ₹{((monthlyUdhaar?.udhaarGivenPaise ?? 0) / 100).toFixed(2)}
                </Text>
                <View style={styles.kpiSubRow}>
                  <View style={[styles.statusDot, { backgroundColor: theme.colors.status.lowStock }]} />
                  <Text style={styles.metricSubAmber}>
                    {monthlyUdhaar?.monthName || 'This month'}
                  </Text>
                </View>
              </TactilePressable>

              <TactilePressable
                deformMode="card"
                containerStyle={{ flex: 1 }}
                style={styles.metricCard}
                onPress={onOpenCustomers}
              >
                <Text style={styles.metricLabel}>Month Udhaar Collected</Text>
                <Text style={styles.metricAmount}>
                  ₹{((monthlyUdhaar?.udhaarCollectedPaise ?? 0) / 100).toFixed(2)}
                </Text>
                <View style={styles.kpiSubRow}>
                  <View style={[styles.statusDot, { backgroundColor: theme.colors.status.inStock }]} />
                  <Text style={styles.metricSubPositive}>
                    Net: ₹{((monthlyUdhaar?.netUdhaarPaise ?? 0) / 100).toFixed(2)}
                  </Text>
                </View>
              </TactilePressable>
            </View>
          </View>

          {/* Sales Monthly & Daily Revenue Sine-Wave Graph (Owner Only) */}
          {canViewReports ? (
            <SalesMonthlyGraph
              onRefreshTrigger={graphRefreshTick}
              onSelectDay={(dayMs) => setSelectedDateMs(dayMs)}
              onOpenDayBills={(dayMs, dp) =>
                setDayBillsFilter({
                  startMs: getIstDayStart(dayMs),
                  endMs: getIstDayEnd(dayMs),
                  label: dp.dateStr,
                })
              }
            />
          ) : null}

          {/* Compact Low-Stock Table */}
          <View style={styles.lowStockSection}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>
                Low stock ({summary?.lowStockCount ?? 0})
              </Text>
              {onOpenCatalog ? (
                <TouchableOpacity onPress={onOpenCatalog} accessibilityLabel="View product catalog">
                  <Text style={styles.viewCatalogLink}>View catalog</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {summary?.lowStockProducts.length === 0 ? (
              <View style={styles.allStockHealthyCard}>
                <View style={styles.kpiSubRow}>
                  <View style={[styles.statusDot, { backgroundColor: theme.colors.status.inStock }]} />
                  <Text style={styles.allStockHealthyTitle}>All inventory healthy</Text>
                </View>
                <Text style={styles.allStockHealthySub}>
                  No products are at or below their low-stock threshold.
                </Text>
              </View>
            ) : (
              <View style={styles.compactTable}>
                <View style={styles.tableHeaderRow}>
                  <Text style={[styles.tableHeaderCell, { flex: 1 }]}>Item</Text>
                  <Text style={[styles.tableHeaderCell, { width: 76 }]}>Status</Text>
                  <Text style={[styles.tableHeaderCell, { width: 84, textAlign: 'right' }]}>Stock</Text>
                </View>
                {summary?.lowStockProducts.map((p) => {
                  const stockUnits = formatMixedStock(p.stock_milli, p.unit, p.units ?? []);
                  const thresholdUnits = formatMixedStock(p.low_stock_milli, p.unit, p.units ?? []);
                  const isNegative = p.stock_milli < 0;
                  const dotColor = isNegative ? theme.colors.status.outOfStock : theme.colors.status.lowStock;

                  return (
                    <TactilePressable
                      key={p.id}
                      deformMode="card"
                      style={styles.tableRow}
                      onPress={() => setStockModalProduct(p)}
                      accessibilityLabel={`Restock ${p.name}, ${stockUnits} remaining`}
                    >
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={styles.lowStockName} numberOfLines={1}>
                          {p.name}
                        </Text>
                        <Text style={styles.tableMetaText}>Min {thresholdUnits}</Text>
                      </View>
                      <View style={styles.tableStatusCell}>
                        <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
                        <Text style={isNegative ? styles.negativeText : styles.lowStatusText}>
                          {isNegative ? 'Out' : 'Low'}
                        </Text>
                      </View>
                      <Text style={styles.tableFigureCell}>
                        {stockUnits}
                      </Text>
                    </TactilePressable>
                  );
                })}
              </View>
            )}
          </View>
        </ScrollView>
      )}

      {/* Items Bought List Modal */}
      <Modal
        visible={boughtModalTitle !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setBoughtModalTitle(null)}
      >
        <View style={{ flex: 1, backgroundColor: theme.colors.surface.overlay, justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: theme.colors.surface.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '75%', padding: 20 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={{ fontSize: 17, fontWeight: '600', color: theme.colors.text.primary }}>{boughtModalTitle}</Text>
              <TouchableOpacity onPress={() => setBoughtModalTitle(null)} style={{ padding: 6 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: theme.colors.brand.accent }}>Close</Text>
              </TouchableOpacity>
            </View>
            {boughtItems.length === 0 ? (
              <Text style={{ color: theme.colors.text.muted, textAlign: 'center', paddingVertical: 24 }}>
                No purchased items recorded in this period.
              </Text>
            ) : (
              <FlatList
                data={boughtItems}
                keyExtractor={(it) => `${it.id}-${it.at}`}
                renderItem={({ item }) => (
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.surface.divider }}>
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colors.text.primary }}>{item.name}</Text>
                      <Text style={{ fontSize: 12, color: theme.colors.text.muted }}>
                        {item.quantity} · {new Date(item.at).toLocaleDateString()}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colors.text.primary }}>
                      {item.amount_paise > 0 ? `₹${(item.amount_paise / 100).toFixed(2)}` : 'Stock-In'}
                    </Text>
                  </View>
                )}
              />
            )}
          </View>
        </View>
      </Modal>

      {/* Quick Restock Modal */}
      <StockSheetModal
        visible={Boolean(stockModalProduct)}
        product={stockModalProduct}
        onClose={() => setStockModalProduct(null)}
        onSuccess={loadSummary}
      />

      {/* Staff Stock Requests Approval Queue */}
      <StockRequestsModal
        visible={showRequestsModal}
        onClose={() => setShowRequestsModal(false)}
        onUpdated={loadSummary}
      />

      {/* Cash Day-Close Modal (§FE-36) */}
      <CashCloseModal
        visible={showCashClose}
        onClose={() => setShowCashClose(false)}
      />

      {/* Pending Sync / Outbox Details Modal */}
      <SyncHealthModal
        visible={showSyncHealth}
        onClose={() => setShowSyncHealth(false)}
        onSynced={loadSummary}
      />

      {/* Day Bills Modal */}
      <MyBillsModal
        visible={!!dayBillsFilter}
        dayFilter={dayBillsFilter}
        onClose={() => setDayBillsFilter(null)}
      />

      {/* Direct Date Picker Modal */}
      <Modal
        visible={datePickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDatePickerVisible(false)}
      >
        <View style={styles.dateOverlay}>
          <View style={styles.dateSheet}>
            <View style={styles.dateHeader}>
              <Text style={styles.dateTitle}>Jump to Date</Text>
              <TouchableOpacity onPress={() => setDatePickerVisible(false)}>
                <Text style={styles.dateClose}>Close</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.dateInputRow}>
              <View style={styles.dateFieldCol}>
                <Text style={styles.dateFieldLabel}>Day (DD)</Text>
                <TextInput
                  style={styles.dateFieldInput}
                  value={pickDay}
                  onChangeText={setPickDay}
                  keyboardType="number-pad"
                  maxLength={2}
                  placeholder="07"
                />
              </View>
              <View style={styles.dateFieldCol}>
                <Text style={styles.dateFieldLabel}>Month (MM)</Text>
                <TextInput
                  style={styles.dateFieldInput}
                  value={pickMonth}
                  onChangeText={setPickMonth}
                  keyboardType="number-pad"
                  maxLength={2}
                  placeholder="12"
                />
              </View>
              <View style={[styles.dateFieldCol, { flex: 1.4 }]}>
                <Text style={styles.dateFieldLabel}>Year (YYYY)</Text>
                <TextInput
                  style={styles.dateFieldInput}
                  value={pickYear}
                  onChangeText={setPickYear}
                  keyboardType="number-pad"
                  maxLength={4}
                  placeholder="2026"
                />
              </View>
            </View>
            <View style={styles.dateActionRow}>
              <TouchableOpacity
                style={styles.dateSecondaryBtn}
                onPress={() => handleApplyPickedDate(false)}
              >
                <Text style={styles.dateSecondaryText}>Show Report</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.datePrimaryBtn}
                onPress={() => handleApplyPickedDate(true)}
              >
                <Text style={styles.datePrimaryText}>Show Report & Bills</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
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
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight ? StatusBar.currentHeight + 12 : 40) : 16,
    paddingBottom: 16,
    backgroundColor: theme.colors.surface.cardWarm,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.surface.border,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
    marginRight: 8,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
  },
  avatarPill: {
    width: 40,
    height: 40,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 16,
    fontWeight: '800',
    color: theme.colors.brand.accent,
  },
  shopTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  dateSubtitle: {
    fontSize: 11,
    color: theme.colors.text.secondary,
    marginTop: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
  },
  headerActionPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  syncStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 6,
  },
  syncDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  syncDotGreen: {
    backgroundColor: '#EA580C',
  },
  syncDotAmber: {
    backgroundColor: '#F59E0B',
  },
  syncStatusText: {
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 120,
  },
  heroCard: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    padding: 20,
    marginBottom: 24,
    ...theme.hairlines.card,
    ...theme.shadows.card,
  },
  heroHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  heroLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: theme.colors.text.secondary,
  },
  heroLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  backTodayChip: {
    backgroundColor: theme.colors.surface.input,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.brand.primary,
  },
  backTodayText: {
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.brand.primaryDark,
  },
  dayCardsSection: {
    marginBottom: 16,
  },
  dayCardsHint: {
    fontSize: 12,
    color: theme.colors.text.muted,
  },
  pickDateBtn: {
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    borderRadius: theme.radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pickDateBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.brand.primaryDark,
  },
  dateOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  dateSheet: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    padding: 18,
  },
  dateHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dateTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  dateClose: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.brand.primaryDark,
  },
  dateInputRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  dateFieldCol: {
    flex: 1,
  },
  dateFieldLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.text.secondary,
    marginBottom: 4,
  },
  dateFieldInput: {
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    borderRadius: theme.radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 10,
    fontSize: 16,
    fontWeight: '600',
    color: theme.colors.text.primary,
    textAlign: 'center',
  },
  dateActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },
  dateSecondaryBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    alignItems: 'center',
  },
  dateSecondaryText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  datePrimaryBtn: {
    flex: 1.3,
    paddingVertical: 12,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.brand.primary,
    alignItems: 'center',
  },
  datePrimaryText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  dayCardsScroll: {
    gap: 10,
    paddingRight: 8,
  },
  dayCard: {
    width: 110,
    padding: 12,
    borderRadius: theme.radii.card,
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
  },
  dayCardActive: {
    backgroundColor: theme.colors.brand.primary,
    borderColor: theme.colors.brand.primaryDark,
  },
  dayCardDate: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  dayCardDateActive: {
    color: '#FFFFFF',
  },
  dayCardSub: {
    fontSize: 11,
    color: theme.colors.text.muted,
    marginTop: 1,
  },
  dayCardSubActive: {
    color: 'rgba(255,255,255,0.82)',
  },
  dayCardAmount: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: theme.colors.text.primary,
    marginTop: 8,
  },
  dayCardAmountActive: {
    color: '#FFFFFF',
  },
  dayCardBills: {
    fontSize: 11,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },
  heroAmount: {
    fontSize: 32,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: theme.colors.text.primary,
    marginTop: 4,
  },
  billCountBadge: {
    backgroundColor: theme.colors.surface.input,
    borderRadius: theme.radii.sm,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
  },
  billCountText: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    color: theme.colors.text.secondary,
  },
  heroSellBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: theme.radii.md,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroSellBtnText: {
    color: theme.colors.text.inverse,
    fontSize: 14,
    fontWeight: '500',
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '500',
    color: theme.colors.text.secondary,
    marginBottom: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  viewCatalogLink: {
    fontSize: 13,
    fontWeight: '500',
    color: theme.colors.brand.primaryDark,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  metricCard: {
    flex: 1,
    padding: 16,
    borderRadius: theme.radii.card,
    backgroundColor: theme.colors.surface.card,
    ...theme.hairlines.card,
    ...theme.shadows.card,
  },
  metricCardCash: {
    backgroundColor: theme.colors.surface.card,
  },
  metricCardUpi: {
    backgroundColor: theme.colors.surface.card,
  },
  metricCardCredit: {
    backgroundColor: theme.colors.surface.card,
  },
  metricCardPayments: {
    backgroundColor: theme.colors.surface.card,
  },
  metricLabel: {
    fontSize: 13,
    fontWeight: '400',
    color: theme.colors.text.secondary,
  },
  metricAmount: {
    fontSize: 22,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: theme.colors.text.primary,
    marginTop: 4,
  },
  kpiSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  metricSubPositive: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.financial.sales,
  },
  metricSubBlue: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.brand.primaryDark,
  },
  metricSubAmber: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.brand.amberDark,
  },
  compactTable: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    ...theme.hairlines.card,
    ...theme.shadows.card,
    overflow: 'hidden',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: theme.colors.surface.input,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.surface.border,
  },
  tableHeaderCell: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.surface.border,
  },
  tableMetaText: {
    fontSize: 11,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  tableStatusCell: {
    width: 76,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  lowStatusText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.brand.amberDark,
  },
  tableFigureCell: {
    width: 84,
    textAlign: 'right',
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    color: theme.colors.text.primary,
  },
  metricSub: {
    fontSize: 12,
    fontWeight: '400',
    color: theme.colors.text.muted,
    marginTop: 4,
  },
  lowStockSection: {
    marginTop: 16,
  },
  allStockHealthyCard: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    padding: 20,
    alignItems: 'center',
    ...theme.hairlines.card,
    ...theme.shadows.card,
  },
  allStockHealthyTitle: {
    fontSize: 14,
    fontWeight: '500',
    color: theme.colors.brand.primaryDark,
  },
  allStockHealthySub: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginTop: 4,
    textAlign: 'center',
  },
  lowStockCard: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    padding: 16,
    marginBottom: 8,
    ...theme.hairlines.card,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lowStockLeft: {
    flex: 1,
    marginRight: 10,
  },
  lowStockName: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  lowStockDetail: {
    fontSize: 11,
    color: '#991B1B',
    marginTop: 2,
  },
  negativeText: {
    fontWeight: '700',
    color: '#DC2626',
  },
  restockQuickBtn: {
    backgroundColor: theme.colors.surface.input,
    ...theme.hairlines.button,
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  restockQuickBtnText: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.text.primary,
  },
  requestsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF3C7',
    borderRadius: theme.radii.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  requestsBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  requestsDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#D97706',
  },
  requestsBannerTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#92400E',
  },
  requestsBannerSub: {
    fontSize: 12,
    color: '#B45309',
    marginTop: 1,
  },
  requestsBannerAction: {
    fontSize: 13,
    fontWeight: '700',
    color: '#14532D',
    marginLeft: 8,
  },
  monthlyUdhaarCard: {
    marginTop: 4,
    marginBottom: 8,
  },
  monthlyUdhaarHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    gap: 8,
  },
  monthlyUdhaarSub: {
    fontSize: 11,
    color: theme.colors.text.secondary,
    marginTop: -6,
  },
  monthNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  monthNavBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: theme.colors.surface.input,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthNavArrow: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
    lineHeight: 18,
  },
  monthNavLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.brand.primaryDark,
  },
});
