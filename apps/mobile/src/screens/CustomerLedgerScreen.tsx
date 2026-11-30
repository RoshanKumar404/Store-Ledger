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
import { theme } from '../theme/tokens';
import { getDatabase } from '../db';
import { LedgerService, type LedgerEntryWithRunningBalance } from '../services/ledger.service';
import { RecordPaymentModal } from '../components/ledger/RecordPaymentModal';
import { Ionicons } from '@expo/vector-icons';
import type { CustomerWithBalance } from '../db/repositories/interfaces/customer.interface';

interface CustomerLedgerScreenProps {
  customer: CustomerWithBalance;
  onBack: () => void;
  onBalanceUpdated?: (newBalancePaise: number) => void;
}

export function CustomerLedgerScreen({
  customer: initialCustomer,
  onBack,
  onBalanceUpdated,
}: CustomerLedgerScreenProps) {
  const [customer, setCustomer] = useState<CustomerWithBalance>(initialCustomer);
  const [entries, setEntries] = useState<LedgerEntryWithRunningBalance[]>([]);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [paymentModalVisible, setPaymentModalVisible] = useState(false);

  const loadLedger = useCallback(async () => {
    try {
      const db = await getDatabase();
      const ledgerService = new LedgerService(db);

      const [updatedBalance, ledgerEntries] = await Promise.all([
        ledgerService.getCustomerBalancePaise(customer.id),
        ledgerService.getCustomerLedgerWithRunningBalance(customer.id),
      ]);

      setCustomer((prev) => ({
        ...prev,
        owed_paise: updatedBalance,
      }));
      setEntries(ledgerEntries);

      if (onBalanceUpdated) {
        onBalanceUpdated(updatedBalance);
      }
    } catch {
      // Handled silently
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, [customer.id, onBalanceUpdated]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await loadLedger();
  }, [loadLedger]);

  const handlePaymentSuccess = useCallback(
    (newBalancePaise: number) => {
      setCustomer((prev) => ({
        ...prev,
        owed_paise: newBalancePaise,
      }));
      loadLedger();
    },
    [loadLedger],
  );

  const balanceRupees = (customer.owed_paise / 100).toFixed(2);
  const isOwing = customer.owed_paise > 0;

  const renderLedgerItem = useCallback(
    ({ item }: { item: LedgerEntryWithRunningBalance }) => {
      const isCredit = item.delta_paise > 0;
      const deltaRupees = (Math.abs(item.delta_paise) / 100).toFixed(2);
      const runningRupees = (item.runningBalancePaise / 100).toFixed(2);
      const dateStr = new Date(item.at).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const timeStr = new Date(item.at).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      });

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

            <Text style={styles.entryTimestamp}>
              {dateStr} · {timeStr}
            </Text>

            {item.ref_id ? (
              <Text style={styles.entryRef} numberOfLines={1}>
                Ref: {item.ref_id}
              </Text>
            ) : null}
          </View>

          <View style={styles.entryRight}>
            <Text
              style={[
                styles.entryDelta,
                isCredit ? styles.entryDeltaDebit : styles.entryDeltaCredit,
              ]}
            >
              {isCredit ? `+₹${deltaRupees}` : `-₹${deltaRupees}`}
            </Text>

            <Text style={styles.runningBalanceText}>
              Bal: ₹{runningRupees}
            </Text>
          </View>
        </View>
      );
    },
    [],
  );

  const keyExtractor = useCallback((item: LedgerEntryWithRunningBalance) => item.id, []);

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header Bar */}
      <View style={styles.headerBar}>
        <TouchableOpacity
          onPress={onBack}
          style={styles.backButton}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name="arrow-back" size={18} color={theme.colors.text.primary} style={{ marginRight: 4 }} />
          <Text style={styles.backButtonText}>Back</Text>
        </TouchableOpacity>

        <View style={styles.headerTitleGroup}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {customer.name}
          </Text>
          <Text style={styles.headerSubtitle}>
            {customer.phone || 'No phone'} · Udhaar Khata
          </Text>
        </View>

        <TouchableOpacity
          style={styles.recordPaymentBtnSmall}
          onPress={() => setPaymentModalVisible(true)}
          activeOpacity={0.85}
        >
          <Ionicons name="wallet-outline" size={14} color="#FFFFFF" style={{ marginRight: 4 }} />
          <Text style={styles.recordPaymentBtnSmallText}>Payment</Text>
        </TouchableOpacity>
      </View>

      {/* Prominent Balance Banner */}
      <View style={[styles.balanceCard, isOwing ? styles.balanceCardOwing : styles.balanceCardSettled]}>
        <View>
          <Text style={[styles.balanceLabel, isOwing ? styles.balanceLabelOwing : styles.balanceLabelSettled]}>
            {isOwing ? 'TOTAL OUTSTANDING UDHAAR' : 'ACCOUNT STATUS'}
          </Text>
          <Text style={[styles.balanceAmount, isOwing ? styles.balanceAmountOwing : styles.balanceAmountSettled]}>
            ₹{balanceRupees}
          </Text>
        </View>

        <TouchableOpacity
          style={[styles.recordPaymentActionBtn, !isOwing && styles.recordPaymentActionBtnSettled]}
          onPress={() => setPaymentModalVisible(true)}
          activeOpacity={0.88}
        >
          <Text style={styles.recordPaymentActionBtnText}>Record Payment</Text>
        </TouchableOpacity>
      </View>

      {/* Ledger Transaction History Section */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>TRANSACTION TIMELINE</Text>
        <Text style={styles.entryCountText}>{entries.length} entries</Text>
      </View>

      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={theme.colors.brand.primary} />
        </View>
      ) : (
        <FlatList
          data={entries}
          keyExtractor={keyExtractor}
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
                Transactions will appear here when credit sales or payments are recorded for {customer.name}.
              </Text>
            </View>
          }
        />
      )}

      {/* Record Payment Modal */}
      <RecordPaymentModal
        visible={paymentModalVisible}
        customer={customer}
        onClose={() => setPaymentModalVisible(false)}
        onSuccess={handlePaymentSuccess}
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
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight ? StatusBar.currentHeight + 10 : 38) : 14,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 10,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  backButtonText: {
    fontSize: 14,
    fontWeight: '500',
    color: theme.colors.text.primary,
  },
  headerTitleGroup: {
    flex: 1,
    marginRight: 8,
  },
  headerTitle: {
    fontFamily: theme.typography.fontFamily.bold,
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  headerSubtitle: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginTop: 1,
  },
  recordPaymentBtnSmall: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: theme.radii.md,
  },
  recordPaymentBtnSmallText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.inverse,
  },
  balanceCard: {
    margin: 16,
    padding: 16,
    borderRadius: theme.radii.card,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    ...theme.shadows.card,
  },
  balanceCardOwing: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  balanceCardSettled: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  balanceLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  balanceLabelOwing: {
    color: '#991B1B',
  },
  balanceLabelSettled: {
    color: '#065F46',
  },
  balanceAmount: {
    fontSize: 26,
    fontWeight: '800',
    marginTop: 4,
  },
  balanceAmountOwing: {
    color: '#991B1B',
  },
  balanceAmountSettled: {
    color: '#065F46',
  },
  recordPaymentActionBtn: {
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: theme.radii.md,
  },
  recordPaymentActionBtnSettled: {
    backgroundColor: theme.colors.brand.primaryDark,
  },
  recordPaymentActionBtnText: {
    color: theme.colors.text.inverse,
    fontSize: 13,
    fontWeight: '500',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.secondary,
    letterSpacing: 0.5,
  },
  entryCountText: {
    fontSize: 11,
    color: theme.colors.text.muted,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 100,
  },
  entryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.md,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  entryLeft: {
    flex: 1,
    marginRight: 12,
  },
  reasonBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    marginBottom: 4,
  },
  reasonBadgePayment: {
    backgroundColor: '#ECFDF5',
  },
  reasonBadgeSale: {
    backgroundColor: '#FEF2F2',
  },
  reasonBadgeOpening: {
    backgroundColor: '#EFF6FF',
  },
  reasonBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  reasonTextPayment: {
    color: '#047857',
  },
  reasonTextSale: {
    color: '#B91C1C',
  },
  reasonTextOpening: {
    color: '#1E40AF',
  },
  entryTimestamp: {
    fontSize: 11,
    color: theme.colors.text.muted,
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
    fontSize: 17,
    fontWeight: '800',
  },
  entryDeltaDebit: {
    color: '#DC2626',
  },
  entryDeltaCredit: {
    color: '#059669',
  },
  runningBalanceText: {
    fontSize: 11,
    color: theme.colors.text.secondary,
    marginTop: 3,
    fontWeight: '600',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 56,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 13,
    color: theme.colors.text.secondary,
    textAlign: 'center',
    lineHeight: 18,
  },
});
