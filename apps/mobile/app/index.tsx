import { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  SafeAreaView,
  ActivityIndicator,
  AppState,
  Animated,
  Easing,
} from 'react-native';
import { theme } from '../src/theme/tokens';
import { useSessionStore } from '../src/store/session.store';
import { useCan } from '../src/hooks/useCan';
import { checkServerHealth } from '../src/api/health.api';
import { restoreSession } from '../src/auth/session-manager';
import { runSyncCycle } from '../src/services/sync.service';
import { AuthScreen } from '../src/screens/AuthScreen';
import { DOCK_TABS, DockTab } from '../src/components/FloatingBottomDock';
import { getDatabase } from '../src/db';
import { ProductCatalogScreen } from '../src/screens/ProductCatalogScreen';
import { CustomerListScreen } from '../src/screens/CustomerListScreen';
import { SellScreen } from '../src/screens/SellScreen';
import { TodayScreen } from '../src/screens/TodayScreen';
import { SettingsModal } from '../src/components/settings/SettingsModal';
import { AddTransactionModal } from '../src/components/transactions/AddTransactionModal';
import { TactilePressable } from '../src/components/common/TactilePressable';
import { Ionicons } from '@expo/vector-icons';

export default function DashboardScreen() {
  const [activeDockTab, setActiveDockTab] = useState<DockTab>('REPORT');
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(true);
  const [showAccountModal, setShowAccountModal] = useState<boolean>(false);
  const [showAddTransactionModal, setShowAddTransactionModal] = useState<boolean>(false);

  const isAuthenticated = useSessionStore((state) => state.isAuthenticated);
  const user = useSessionStore((state) => state.user);
  const setSyncStatus = useSessionStore((state) => state.setSyncStatus);
  const setOnlineStatus = useSessionStore((state) => state.setOnlineStatus);

  const canSell = useCan('sell');
  const canViewReports = useCan('view_reports');
  const canViewStock = useCan('stock_view');
  const canAddExpense = useCan('expense_add');
  const canProposeStock = useCan('stock_propose');

  const fadeAnim = useRef(new Animated.Value(1)).current;
  const translateYAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    fadeAnim.setValue(0.85);
    translateYAnim.setValue(5);
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 150,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateYAnim, {
        toValue: 0,
        duration: 150,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [activeDockTab]);

  useEffect(() => {
    if (!canViewReports) {
      if (canSell) {
        setActiveDockTab((prev) => (prev === 'REPORT' ? 'SALES' : prev));
      } else if (canViewStock) {
        setActiveDockTab((prev) => (prev === 'REPORT' || prev === 'SALES' ? 'STOCK' : prev));
      }
    }
  }, [canViewReports, canSell, canViewStock]);

  useEffect(() => {
    if (!isAuthenticated) return;
    runSyncCycle().catch(() => {});

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        runSyncCycle().catch(() => {});
      }
    });
    return () => sub.remove();
  }, [isAuthenticated]);

  useEffect(() => {
    let isMounted = true;

    // 1. Restore persistent session from Keystore (§FE-03)
    restoreSession().finally(() => {
      if (isMounted) {
        setIsRestoringSession(false);
      }
    });

    // 2. Run server health check (§FE-01)
    checkServerHealth().then((res) => {
      if (res.ok) {
        setOnlineStatus(true);
        setSyncStatus('ALL_SAVED');
      } else {
        setOnlineStatus(false);
        setSyncStatus('OFFLINE');
      }
    });

    return () => {
      isMounted = false;
    };
  }, [setOnlineStatus, setSyncStatus]);

  if (isRestoringSession) {
    return (
      <SafeAreaView
        style={[
          styles.container,
          { justifyContent: 'center', alignItems: 'center', backgroundColor: theme.colors.surface.background },
        ]}
      >
        <ActivityIndicator size="large" color={theme.colors.brand.primary} />
        <Text style={{ marginTop: 16, fontSize: 15, color: theme.colors.text.secondary }}>
          Loading Kirana Ledger...
        </Text>
      </SafeAreaView>
    );
  }

  if (!isAuthenticated) {
    return <AuthScreen onSuccess={() => {}} />;
  }

  return (
    <View style={styles.container}>
      <Animated.View
        key={activeDockTab}
        style={{
          flex: 1,
          opacity: fadeAnim,
          transform: [{ translateY: translateYAnim }],
        }}
      >
        {activeDockTab === 'STOCK' ? (
          <ProductCatalogScreen onBack={() => setActiveDockTab('REPORT')} />
        ) : activeDockTab === 'CUSTOMERS' ? (
          <CustomerListScreen onBack={() => setActiveDockTab('REPORT')} />
        ) : activeDockTab === 'SALES' ? (
          <SellScreen
            onBack={() => setActiveDockTab('REPORT')}
            onProceedToCheckout={async (cartItems) => {
              const db = await getDatabase();
              // Execute POS cash checkout for current cart
              await db.sales.executeCheckout({
                createdBy: user?.id || 'owner',
                payment: 'CASH',
                items: cartItems.map((item) => ({
                  productId: item.productId,
                  qtyMilli: item.qtyMilli,
                  unitPricePaise: item.unitPricePaise,
                })),
              });
              setActiveDockTab('REPORT');
            }}
          />
        ) : (
          <TodayScreen
            onOpenSell={() => setActiveDockTab('SALES')}
            onOpenCatalog={() => setActiveDockTab('STOCK')}
            onOpenCustomers={() => setActiveDockTab('CUSTOMERS')}
            onOpenAccount={() => setShowAccountModal(true)}
          />
        )}
      </Animated.View>

      {/* Floating Cyan/Teal Bottom Dock Navigation */}
      <View style={styles.floatingDock}>
        {DOCK_TABS.filter((tab) => {
          if (tab.id === 'REPORT') return canViewReports;
          if (tab.id === 'SALES') return canSell;
          if (tab.id === 'STOCK') return canViewStock;
          if (tab.id === 'ADD') return canSell || canAddExpense || canProposeStock;
          return true;
        }).map((tab) => {
          const isActive = activeDockTab === tab.id;
          const iconName =
            tab.id === 'ADD'
              ? 'add-circle'
              : tab.id === 'SALES'
                ? (isActive ? 'cart' : 'cart-outline')
                : tab.id === 'STOCK'
                  ? (isActive ? 'cube' : 'cube-outline')
                  : (isActive ? 'stats-chart' : 'stats-chart-outline');

          return (
            <TactilePressable
              key={tab.id}
              deformMode="button"
              accessibilityLabel={`${tab.label} tab`}
              accessibilityState={{ selected: isActive }}
              containerStyle={styles.dockTabWrapper}
              style={[styles.dockTab, isActive && styles.dockTabActive]}
              onPress={() => {
                if (tab.id === 'ADD') {
                  setShowAddTransactionModal(true);
                } else {
                  setActiveDockTab(tab.id);
                }
              }}
            >
              <Ionicons
                name={iconName as any}
                size={tab.id === 'ADD' ? 24 : 20}
                color={isActive ? theme.colors.dock.activeText : theme.colors.dock.inactiveText}
              />
              <Text style={[styles.dockLabel, isActive && styles.dockLabelActive]}>
                {tab.label}
              </Text>
            </TactilePressable>
          );
        })}
      </View>

      {/* 2-Tab Add Transaction Modal (Expense & Stock Purchase) */}
      <AddTransactionModal
        visible={showAddTransactionModal}
        onClose={() => setShowAddTransactionModal(false)}
      />

      {/* Settings & Account Modal (§FE-11) */}
      <SettingsModal
        visible={showAccountModal}
        onClose={() => setShowAccountModal(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
  },
  header: {
    backgroundColor: theme.colors.brand.accent,
    paddingBottom: theme.spacing.md,
    borderBottomLeftRadius: theme.radii.card,
    borderBottomRightRadius: theme.radii.card,
  },
  headerContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.sm,
  },
  avatarButton: {
    width: 40,
    height: 40,
    borderRadius: theme.radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  headerTitle: {
    fontSize: theme.typography.fontSize.title,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.text.inverse,
    letterSpacing: 0.5,
  },
  cloudButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: theme.radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cloudBadge: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cloudDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginRight: 5,
  },
  cloudBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  walBadge: {
    backgroundColor: theme.colors.brand.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: theme.radii.sm,
    marginRight: 10,
  },
  walBadgeText: {
    color: theme.colors.brand.primary,
    fontWeight: '800',
    fontSize: 11,
    letterSpacing: 0.5,
  },
  saleBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: theme.radii.sm,
    marginRight: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  saleBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: theme.colors.text.secondary,
  },
  connectivityBanner: {
    marginTop: theme.spacing.xs,
    paddingHorizontal: theme.spacing.lg,
    alignItems: 'center',
  },
  connectivityText: {
    fontSize: theme.typography.fontSize.caption,
    color: theme.colors.brand.accentLight,
    fontWeight: theme.typography.fontWeight.medium,
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: theme.spacing.lg,
    paddingBottom: 100, // Space for floating bottom dock
  },
  periodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: theme.spacing.md,
    gap: theme.spacing.md,
  },
  periodCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    ...theme.shadows.card,
  },
  periodCenter: {
    alignItems: 'center',
  },
  periodLabel: {
    fontSize: theme.typography.fontSize.overline,
    color: theme.colors.text.muted,
    letterSpacing: 1,
    fontWeight: theme.typography.fontWeight.bold,
  },
  periodValue: {
    fontSize: theme.typography.fontSize.callout,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.text.primary,
  },
  arrowButton: {
    padding: theme.spacing.xs,
  },
  arrowText: {
    fontSize: 20,
    color: theme.colors.brand.accent,
    fontWeight: 'bold',
  },
  exportButton: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadows.card,
  },
  exportIcon: {
    fontSize: 16,
    color: theme.colors.brand.accent,
  },
  exportText: {
    fontSize: theme.typography.fontSize.caption,
    color: theme.colors.text.primary,
    fontWeight: theme.typography.fontWeight.semiBold,
  },
  promoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: theme.colors.brand.accentLight,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.lg,
  },
  promoLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  promoIcon: {
    fontSize: 18,
  },
  promoTitle: {
    fontSize: theme.typography.fontSize.callout,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.dock.activeText,
  },
  promoSubtitle: {
    fontSize: theme.typography.fontSize.caption,
    color: theme.colors.text.secondary,
  },
  promoAction: {
    backgroundColor: theme.colors.brand.accent,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.pill,
  },
  promoActionText: {
    color: theme.colors.text.inverse,
    fontSize: theme.typography.fontSize.caption,
    fontWeight: theme.typography.fontWeight.bold,
  },
  metricGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    marginBottom: theme.spacing.xl,
  },
  metricCard: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    padding: theme.spacing.lg,
    ...theme.shadows.card,
  },
  metricLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metricLabel: {
    fontSize: theme.typography.fontSize.callout,
    color: theme.colors.text.secondary,
    marginBottom: theme.spacing.xs,
  },
  infoIcon: {
    fontSize: 14,
    color: theme.colors.text.muted,
  },
  metricValue: {
    fontSize: theme.typography.fontSize.title,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.text.primary,
  },
  metricSubtitle: {
    fontSize: theme.typography.fontSize.caption,
    color: theme.colors.text.muted,
    marginTop: theme.spacing.xxs,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing.sm,
  },
  sectionTitle: {
    fontSize: theme.typography.fontSize.subtitle,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.text.primary,
  },
  sectionLink: {
    fontSize: theme.typography.fontSize.callout,
    color: theme.colors.brand.accent,
    fontWeight: theme.typography.fontWeight.semiBold,
  },
  trendsCard: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    padding: theme.spacing.lg,
    marginBottom: theme.spacing.xl,
    ...theme.shadows.card,
  },
  trendsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing.md,
  },
  trendsTitle: {
    fontSize: theme.typography.fontSize.subtitle,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.text.primary,
  },
  segmentedControl: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surface.tabTrack,
    borderRadius: theme.radii.pill,
    padding: 3,
  },
  segmentPill: {
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: theme.radii.pill,
  },
  segmentPillActive: {
    backgroundColor: theme.colors.surface.tabPill,
    ...theme.shadows.card,
  },
  segmentText: {
    fontSize: theme.typography.fontSize.caption,
    color: theme.colors.text.secondary,
  },
  segmentTextActive: {
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.text.primary,
  },
  dateSliderRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: theme.spacing.md,
    marginBottom: theme.spacing.lg,
  },
  sliderArrow: {
    fontSize: 16,
    color: theme.colors.brand.accent,
  },
  dateSliderText: {
    fontSize: theme.typography.fontSize.caption,
    color: theme.colors.text.muted,
  },
  chartPlaceholder: {
    height: 80,
    justifyContent: 'flex-end',
  },
  chartBaseline: {
    height: 1,
    backgroundColor: theme.colors.surface.divider,
    marginBottom: theme.spacing.xs,
  },
  chartDates: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  chartDateText: {
    fontSize: 10,
    color: theme.colors.text.muted,
  },
  emptyStateCard: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    padding: theme.spacing.xxxl,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadows.card,
  },
  emptyStateIcon: {
    fontSize: 48,
    marginBottom: theme.spacing.md,
  },
  emptyStateTitle: {
    fontSize: theme.typography.fontSize.subtitle,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.text.primary,
    marginBottom: theme.spacing.xs,
  },
  emptyStateSubtitle: {
    fontSize: theme.typography.fontSize.callout,
    color: theme.colors.text.muted,
    textAlign: 'center',
  },
  salesList: {
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.xl,
  },
  saleItemCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: theme.colors.surface.card,
    borderRadius: theme.radii.card,
    padding: theme.spacing.md,
    ...theme.shadows.card,
  },
  saleItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  saleItemIcon: {
    fontSize: 22,
  },
  saleItemTitle: {
    fontSize: theme.typography.fontSize.callout,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.text.primary,
  },
  saleItemSubtitle: {
    fontSize: theme.typography.fontSize.caption,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },
  saleItemRight: {
    alignItems: 'flex-end',
  },
  saleItemAmount: {
    fontSize: theme.typography.fontSize.callout,
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.financial.sales,
  },
  saleItemStatus: {
    fontSize: theme.typography.fontSize.caption,
    color: theme.colors.brand.accent,
    fontWeight: theme.typography.fontWeight.semiBold,
    marginTop: 2,
  },
  floatingDock: {
    position: 'absolute',
    bottom: theme.spacing.dockMarginBottom,
    left: theme.spacing.lg,
    right: theme.spacing.lg,
    height: theme.spacing.dockHeight,
    backgroundColor: theme.colors.dock.background,
    borderRadius: theme.radii.xl,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 6,
    gap: 6,
    ...theme.hairlines.card,
    ...theme.shadows.dock,
  },
  dockTabWrapper: {
    flex: 1,
    height: '100%',
  },
  dockTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: theme.radii.lg,
    borderCurve: 'continuous',
  },
  dockTabActive: {
    backgroundColor: theme.colors.dock.activePill,
  },
  dockIcon: {
    fontSize: 18,
    color: theme.colors.dock.inactiveText,
  },
  dockIconActive: {
    color: theme.colors.dock.activeText,
  },
  dockLabel: {
    fontSize: 11,
    color: theme.colors.dock.inactiveText,
    marginTop: 3,
    letterSpacing: 0.2,
  },
  dockLabelActive: {
    fontWeight: theme.typography.fontWeight.bold,
    color: theme.colors.dock.activeText,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 5,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  modalCloseText: {
    fontSize: 18,
    color: theme.colors.text.muted,
    fontWeight: '600',
  },
  modalContent: {
    alignItems: 'center',
  },
  modalShopName: {
    fontSize: 20,
    fontWeight: '700',
    color: theme.colors.brand.primary,
    marginBottom: 4,
  },
  modalEmail: {
    fontSize: 14,
    color: theme.colors.text.secondary,
    marginBottom: 8,
  },
  roleBadge: {
    backgroundColor: theme.colors.brand.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 12,
    marginBottom: 20,
  },
  roleBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.brand.primaryDark,
  },
  modalDivider: {
    height: 1,
    backgroundColor: theme.colors.surface.border,
    width: '100%',
    marginBottom: 16,
  },
  logoutButton: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#F87171',
    borderRadius: 10,
    paddingVertical: 12,
    width: '100%',
    alignItems: 'center',
  },
  logoutButtonText: {
    color: '#B91C1C',
    fontSize: 14,
    fontWeight: '700',
  },
});
