import { useState, useEffect, useRef, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  SafeAreaView,
  ActivityIndicator,
  AppState,
  Animated,
  Easing,
  Platform,
  Alert,
  PanResponder,
} from 'react-native';
import { isWithinOfficeHours } from '@kirana/shared';
import { clearAuthSession } from '../src/security/secure-store';
import { getShopProfileRow } from '../src/db/v31-queries';
import { theme } from '../src/theme/tokens';
import { useSessionStore } from '../src/store/session.store';
import { useCan } from '../src/hooks/useCan';
import { checkServerHealth } from '../src/api/health.api';
import { restoreSession } from '../src/auth/session-manager';
import { singleFlightRefresh } from '../src/api/auth.api';
import { requestSync } from '../src/services/sync.service';
import { setOutboxEnqueueListener } from '../src/db/repositories/outbox.repository';
import { AuthScreen } from '../src/screens/AuthScreen';
import { DOCK_TABS, DockTab } from '../src/components/FloatingBottomDock';
import { getDatabase } from '../src/db';
import { ProductCatalogScreen } from '../src/screens/ProductCatalogScreen';
import { CustomerListScreen } from '../src/screens/CustomerListScreen';
import { SellScreen } from '../src/screens/SellScreen';
import { TodayScreen } from '../src/screens/TodayScreen';
import { AnalyticsHubScreen } from '../src/screens/AnalyticsHubScreen';
import { AttendanceSheetScreen } from '../src/components/analytics/AttendanceSheetScreen';
import { SettingsModal } from '../src/components/settings/SettingsModal';
import { AddTransactionModal } from '../src/components/transactions/AddTransactionModal';
import { TactilePressable } from '../src/components/common/TactilePressable';
import { UpdateRequiredModal } from '../src/components/common/UpdateRequiredModal';
import { cleanupExportCache } from '../src/services/bill-export.service';

/**
 * Pure React Native geometric icons for the floating dock so they render
 * reliably across all Android/iOS builds without waiting on font loading.
 */
function DockTabIcon({ tabId, isActive }: { tabId: DockTab; isActive: boolean }) {
  const color = isActive ? '#FFFFFF' : '#94A3B8';

  if (tabId === 'ADD') {
    return (
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 10,
          borderWidth: 1.8,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 10, height: 1.8, backgroundColor: color, borderRadius: 1 }} />
        <View style={{ width: 1.8, height: 10, backgroundColor: color, borderRadius: 1, position: 'absolute' }} />
      </View>
    );
  }

  if (tabId === 'SALES') {
    return (
      <View style={{ width: 20, height: 20, alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            width: 8,
            height: 5,
            borderTopLeftRadius: 4,
            borderTopRightRadius: 4,
            borderWidth: 1.8,
            borderBottomWidth: 0,
            borderColor: color,
          }}
        />
        <View
          style={{
            width: 15,
            height: 11,
            borderRadius: 3,
            borderWidth: 1.8,
            borderColor: color,
            backgroundColor: isActive ? 'rgba(255,255,255,0.2)' : 'transparent',
          }}
        />
      </View>
    );
  }

  if (tabId === 'STOCK') {
    return (
      <View style={{ width: 20, height: 20, alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            width: 16,
            height: 14,
            borderRadius: 3,
            borderWidth: 1.8,
            borderColor: color,
            alignItems: 'center',
          }}
        >
          <View style={{ width: '100%', height: 1.5, backgroundColor: color, marginTop: 3 }} />
          <View style={{ width: 5, height: 2, backgroundColor: color, borderRadius: 1, marginTop: 2 }} />
        </View>
      </View>
    );
  }

  if (tabId === 'ANALYTICS') {
    return (
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 5,
          borderWidth: 1.8,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 9, height: 1.8, backgroundColor: color, marginBottom: 2.5 }} />
        <View style={{ width: 9, height: 1.8, backgroundColor: color }} />
      </View>
    );
  }

  if (tabId === 'ATTENDANCE') {
    return (
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 10,
          borderWidth: 1.8,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      </View>
    );
  }

  return (
    <View
      style={{
        width: 20,
        height: 20,
        flexDirection: 'row',
        alignItems: 'flex-end',
        justifyContent: 'center',
        gap: 2.5,
        paddingBottom: 2,
      }}
    >
      <View style={{ width: 3.5, height: 7, backgroundColor: color, borderRadius: 1.5 }} />
      <View style={{ width: 3.5, height: 13, backgroundColor: color, borderRadius: 1.5 }} />
      <View style={{ width: 3.5, height: 10, backgroundColor: color, borderRadius: 1.5 }} />
    </View>
  );
}

export default function DashboardScreen() {
  const isAuthenticated = useSessionStore((state) => state.isAuthenticated);
  const user = useSessionStore((state) => state.user);
  const setSyncStatus = useSessionStore((state) => state.setSyncStatus);
  const setOnlineStatus = useSessionStore((state) => state.setOnlineStatus);
  const upgradeRequired = useSessionStore((state) => state.upgradeRequired);
  const pendingOpsCount = useSessionStore((state) => state.pendingOpsCount);
  const [updateModalDismissed, setUpdateModalDismissed] = useState(false);

  // Universal Capability Hooks (§FE-26)
  const canSell = useCan('sell');
  const canViewReports = useCan('view_reports');
  const canViewStock = useCan('stock_view');

  // Compute allowed default tab based on capability abstraction
  const defaultTab: DockTab = canViewReports
    ? 'REPORT'
    : canSell
      ? 'SALES'
      : canViewStock
        ? 'STOCK'
        : 'SALES';

  const [activeDockTab, setActiveDockTab] = useState<DockTab>(defaultTab);
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(true);
  const [showAccountModal, setShowAccountModal] = useState<boolean>(false);
  const [showAddTransactionModal, setShowAddTransactionModal] = useState<boolean>(false);
  const [transactionRefreshToken, setTransactionRefreshToken] = useState(0);

  const fadeAnim = useRef(new Animated.Value(1)).current;
  const translateYAnim = useRef(new Animated.Value(0)).current;
  const swipeStateRef = useRef<{ activeDockTab: DockTab; screenTabs: typeof DOCK_TABS }>({
    activeDockTab: defaultTab,
    screenTabs: [],
  });
  const tabSwipeResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        Math.abs(gs.dx) > 32 && Math.abs(gs.dx) > Math.abs(gs.dy) * 2.2,
      onPanResponderRelease: (_evt, gs) => {
        const { activeDockTab: cur, screenTabs: tabs } = swipeStateRef.current;
        if (tabs.length < 2) return;
        const idx = tabs.findIndex((t) => t.id === cur);
        if (idx < 0) return;
        if (gs.dx < -60 && idx < tabs.length - 1) {
          setActiveDockTab(tabs[idx + 1]!.id);
        } else if (gs.dx > 60 && idx > 0) {
          setActiveDockTab(tabs[idx - 1]!.id);
        }
      },
    }),
  ).current;

  // Enforce correct initial dock tab whenever capabilities/user change
  useEffect(() => {
    if (!canViewReports && activeDockTab === 'REPORT') {
      setActiveDockTab(defaultTab);
    }
  }, [activeDockTab, canViewReports, defaultTab]);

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
    cleanupExportCache().catch(() => {});
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      setOutboxEnqueueListener(null);
      return;
    }

    requestSync('startup').catch(() => {});
    singleFlightRefresh().catch(() => {});
    setOutboxEnqueueListener(() => {
      requestSync('local_write', { debounceMs: 2000 }).catch(() => {});
    });

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        singleFlightRefresh().catch(() => {});
        requestSync('foreground').catch(() => {});
      }
    });

    const timer = setInterval(() => {
      if (AppState.currentState === 'active') {
        requestSync('foreground_poll').catch(() => {});
      }
    }, 30_000);

    const outboxWatcher = setInterval(() => {
      const { pendingOpsCount: pending, syncStatus: status } = useSessionStore.getState();
      if (AppState.currentState === 'active' && pending > 0 && status !== 'SYNCING') {
        requestSync('outbox_retry_watcher').catch(() => {});
      }
    }, 10_000);

    return () => {
      sub.remove();
      clearInterval(timer);
      clearInterval(outboxWatcher);
      setOutboxEnqueueListener(null);
    };
  }, [isAuthenticated]);

  useEffect(() => {
    let isMounted = true;

    restoreSession().finally(() => {
      if (isMounted) {
        setIsRestoringSession(false);
      }
    });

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

  // Hydrate office hours from local shop_profile & enforce auto-logout for staff outside office hours
  useEffect(() => {
    if (!isAuthenticated || !user || user.role === 'OWNER') return;

    let cancelled = false;
    const enforceOfficeHours = async () => {
      if (cancelled) return;
      let start = useSessionStore.getState().shop?.officeStartTime ?? null;
      let end = useSessionStore.getState().shop?.officeEndTime ?? null;

      if (!start || !end) {
        try {
          const db = await getDatabase();
          const row = await getShopProfileRow(db);
          if (row?.office_start_time && row?.office_end_time) {
            start = row.office_start_time;
            end = row.office_end_time;
            useSessionStore.getState().setOfficeHours(start, end);
          }
        } catch {
          // ignore
        }
      }

      if (start && end && !isWithinOfficeHours(Date.now(), start, end)) {
        await clearAuthSession().catch(() => {});
        useSessionStore.getState().clearSession();
        Alert.alert(
          'Office Hours Ended',
          `You have been signed out because office hours (${start} - ${end} IST) have ended.`,
        );
      }
    };

    enforceOfficeHours();
    const interval = setInterval(enforceOfficeHours, 30_000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        enforceOfficeHours();
      }
    });

    return () => {
      cancelled = true;
      clearInterval(interval);
      sub.remove();
    };
  }, [isAuthenticated, user?.id, user?.role]);

  const handleBackToDefault = useCallback(() => {
    setActiveDockTab(defaultTab);
  }, [defaultTab]);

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

  const renderActiveScreen = () => {
    if (activeDockTab === 'ANALYTICS' && user?.role === 'OWNER') {
      return <AnalyticsHubScreen refreshToken={transactionRefreshToken} />;
    }

    if (activeDockTab === 'ATTENDANCE') {
      return <AttendanceSheetScreen />;
    }

    if (activeDockTab === 'REPORT' && canViewReports) {
      return (
        <TodayScreen
          refreshToken={transactionRefreshToken}
          onOpenSell={() => setActiveDockTab('SALES')}
          onOpenCatalog={() => setActiveDockTab('STOCK')}
          onOpenCustomers={() => setActiveDockTab('CUSTOMERS')}
          onOpenAccount={() => setShowAccountModal(true)}
        />
      );
    }

    if (activeDockTab === 'STOCK' && canViewStock) {
      return <ProductCatalogScreen onBack={handleBackToDefault} onOpenAccount={() => setShowAccountModal(true)} refreshToken={transactionRefreshToken} />;
    }

    if (activeDockTab === 'CUSTOMERS') {
      return <CustomerListScreen onBack={handleBackToDefault} />;
    }

    if (activeDockTab === 'SALES' && canSell) {
      return (
        <SellScreen
          onBack={handleBackToDefault}
          onOpenAccount={() => setShowAccountModal(true)}
          onProceedToCheckout={async (cartItems) => {
            const db = await getDatabase();
            await db.sales.executeCheckout({
              createdBy: user?.id || 'owner',
              payment: 'CASH',
              items: cartItems.map((item) => ({
                productId: item.productId,
                qtyMilli: item.qtyMilli,
                unitPricePaise: item.unitPricePaise,
              })),
            });
            handleBackToDefault();
          }}
        />
      );
    }

    // Safety Capability Fallback for Staff
    if (canSell) {
      return (
        <SellScreen
          onBack={handleBackToDefault}
          onOpenAccount={() => setShowAccountModal(true)}
          onProceedToCheckout={() => {}}
        />
      );
    }
    return <ProductCatalogScreen onBack={handleBackToDefault} onOpenAccount={() => setShowAccountModal(true)} refreshToken={transactionRefreshToken} />;
  };

  const availableTabs = DOCK_TABS.filter((tab) => {
    if (tab.id === 'REPORT') return canViewReports;
    if (tab.id === 'ANALYTICS') return user?.role === 'OWNER';
    if (tab.id === 'ATTENDANCE') return user?.role !== 'OWNER';
    if (tab.id === 'SALES') return canSell;
    if (tab.id === 'STOCK') return canViewStock;
    if (tab.id === 'ADD') return user?.role === 'OWNER';
    return true;
  });

  const screenTabs = availableTabs.filter((t) => t.id !== 'ADD');
  swipeStateRef.current = { activeDockTab, screenTabs };

  return (
    <View style={styles.container} {...tabSwipeResponder.panHandlers}>
      <Animated.View
        key={activeDockTab}
        style={{
          flex: 1,
          opacity: fadeAnim,
          transform: [{ translateY: translateYAnim }],
        }}
      >
        {renderActiveScreen()}
      </Animated.View>

      {/* Floating Bottom Navigation Bar (§FE-01) */}
      <View style={styles.floatingDock}>
        {availableTabs.map((tab) => {
          const isActive = activeDockTab === tab.id;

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
              <DockTabIcon tabId={tab.id} isActive={isActive} />
              <Text style={[styles.dockLabel, isActive && styles.dockLabelActive]}>
                {tab.label}
              </Text>
            </TactilePressable>
          );
        })}
      </View>

      {/* 2-Tab Add Transaction Modal */}
      <AddTransactionModal
        visible={showAddTransactionModal}
        onClose={() => setShowAddTransactionModal(false)}
        onTransactionSaved={() => setTransactionRefreshToken((current) => current + 1)}
      />

      {/* Settings & Account Modal */}
      <SettingsModal
        visible={showAccountModal}
        onClose={() => setShowAccountModal(false)}
      />

      {/* Protocol 426 Update Required Modal (§FE-17) */}
      <UpdateRequiredModal
        visible={upgradeRequired && !updateModalDismissed}
        pendingOpsCount={pendingOpsCount}
        onContinueOffline={() => setUpdateModalDismissed(true)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
  },
  floatingDock: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 24 : 16,
    left: theme.spacing.lg,
    right: theme.spacing.lg,
    height: 66,
    backgroundColor: theme.colors.dock.background,
    borderRadius: theme.radii.xl,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 6,
    zIndex: 9999,
    ...theme.hairlines.card,
    ...theme.shadows.dock,
    elevation: 20,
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
  dockLabel: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 2,
    letterSpacing: 0.2,
  },
  dockLabelActive: {
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
