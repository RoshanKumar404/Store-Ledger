import { useState, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  RefreshControl,
  SafeAreaView,
  Platform,
  StatusBar,
} from 'react-native';
import { theme } from '../theme/tokens';
import { useCustomers } from '../hooks/useCustomers';
import { useCan } from '../hooks/useCan';
import { groupDuplicateCustomersByPhone } from '../services/customer.service';
import { CustomerCard } from '../components/customers/CustomerCard';
import { CustomerFormModal } from '../components/customers/CustomerFormModal';
import { CustomerLedgerScreen } from './CustomerLedgerScreen';
import { Ionicons } from '@expo/vector-icons';
import type { CustomerWithBalance } from '../db/repositories/interfaces/customer.interface';

interface CustomerListScreenProps {
  onBack?: () => void;
}

export function CustomerListScreen({ onBack }: CustomerListScreenProps) {
  const canEditCustomer = useCan('CUSTOMER_PATCH');
  const canSellCredit = useCan('sell_credit');
  const canViewReports = useCan('view_reports');

  const {
    customers,
    loading,
    error,
    searchQuery,
    totalOwedPaise,
    setSearchQuery,
    refresh,
    createCustomer,
    updateCustomer,
    deleteCustomer,
    seedSampleCustomers,
  } = useCustomers();

  const [modalVisible, setModalVisible] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerWithBalance | null>(null);
  const [ledgerCustomer, setLedgerCustomer] = useState<CustomerWithBalance | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [showDuplicatesOnly, setShowDuplicatesOnly] = useState(false);

  const duplicateGroups = useMemo(
    () => (canViewReports ? groupDuplicateCustomersByPhone(customers) : []),
    [canViewReports, customers],
  );

  const handleOpenCreate = useCallback(() => {
    setSelectedCustomer(null);
    setModalVisible(true);
  }, []);

  const handleOpenEdit = useCallback((customer: CustomerWithBalance) => {
    setSelectedCustomer(customer);
    setModalVisible(true);
  }, []);

  const handleCloseModal = useCallback(() => {
    setModalVisible(false);
    setSelectedCustomer(null);
  }, []);

  const handleOpenLedger = useCallback((customer: CustomerWithBalance) => {
    setLedgerCustomer(customer);
  }, []);

  const handleCloseLedger = useCallback(() => {
    setLedgerCustomer(null);
    refresh();
  }, [refresh]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await refresh();
    setIsRefreshing(false);
  }, [refresh]);

  const handleSeedSamples = useCallback(async () => {
    if (isSeeding) return;
    setIsSeeding(true);
    try {
      await seedSampleCustomers();
    } finally {
      setIsSeeding(false);
    }
  }, [isSeeding, seedSampleCustomers]);

  const renderCustomerItem = useCallback(
    ({ item }: { item: CustomerWithBalance }) => (
      <CustomerCard
        customer={item}
        onEdit={canEditCustomer ? handleOpenEdit : undefined}
        onPress={canSellCredit || canViewReports ? handleOpenLedger : undefined}
        showBalance={canSellCredit || canViewReports}
      />
    ),
    [canEditCustomer, canSellCredit, canViewReports, handleOpenEdit, handleOpenLedger],
  );

  const keyExtractor = useCallback((item: CustomerWithBalance) => item.id, []);

  // When a customer is selected for ledger detail, render the CustomerLedgerScreen
  if (ledgerCustomer) {
    return (
      <CustomerLedgerScreen
        customer={ledgerCustomer}
        onBack={handleCloseLedger}
        onBalanceUpdated={() => refresh()}
      />
    );
  }

  const totalOwedRupees = (totalOwedPaise / 100).toFixed(2);

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header Bar */}
      <View style={styles.headerBar}>
        {onBack ? (
          <TouchableOpacity onPress={onBack} style={styles.backButton} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="arrow-back" size={18} color={theme.colors.text.primary} style={{ marginRight: 4 }} />
            <Text style={styles.backButtonText}>Back</Text>
          </TouchableOpacity>
        ) : null}
        <View style={styles.headerTitleGroup}>
          <Text style={styles.headerTitle}>Customer Ledger</Text>
          <Text style={styles.headerSubtitle}>Credit Ledger & Customer Directory</Text>
        </View>

        <TouchableOpacity style={styles.addButton} onPress={handleOpenCreate} activeOpacity={0.85}>
          <Ionicons name="person-add" size={15} color={theme.colors.text.inverse} style={{ marginRight: 4 }} />
          <Text style={styles.addButtonText}>Customer</Text>
        </TouchableOpacity>
      </View>

      {/* Udhaar Summary Banner (Only shown if user has sell_credit permission) */}
      {canSellCredit ? (
        <View style={styles.summaryCard}>
          <View style={styles.summaryLeft}>
            <Text style={styles.summaryLabel}>TOTAL OUTSTANDING UDHAAR</Text>
            <Text style={styles.summaryAmount}>₹{totalOwedRupees}</Text>
          </View>
          <View style={styles.summaryRight}>
            <Text style={styles.customerCountBadge}>{customers.length} Customers</Text>
          </View>
        </View>
      ) : null}

      {/* Search Input Bar */}
      <View style={styles.searchSection}>
        <View style={styles.searchInputContainer}>
          <Ionicons name="search" size={18} color={theme.colors.text.muted} style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search by name or phone..."
            placeholderTextColor={theme.colors.text.muted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
          {searchQuery.length > 0 ? (
            <TouchableOpacity
              onPress={() => setSearchQuery('')}
              style={styles.clearSearchBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.clearSearchText}>Clear</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        {canViewReports && duplicateGroups.length > 0 ? (
          <TouchableOpacity
            style={[styles.dupToggleBtn, showDuplicatesOnly && styles.dupToggleBtnActive]}
            onPress={() => setShowDuplicatesOnly((v) => !v)}
            activeOpacity={0.8}
          >
            <Text style={[styles.dupToggleText, showDuplicatesOnly && styles.dupToggleTextActive]}>
              {showDuplicatesOnly
                ? `Showing Duplicates (${duplicateGroups.length}) · Tap for All`
                : `Possible Duplicates (${duplicateGroups.length} phone${duplicateGroups.length === 1 ? '' : 's'})`}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Error Banner */}
      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {/* Customer List */}
      {loading && customers.length === 0 ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={theme.colors.brand.primary} />
          <Text style={styles.loadingText}>Loading customers...</Text>
        </View>
      ) : showDuplicatesOnly && canViewReports ? (
        <FlatList
          data={duplicateGroups}
          keyExtractor={(item) => item.phone}
          contentContainerStyle={styles.listContent}
          renderItem={({ item: group }) => (
            <View style={styles.dupGroupBox}>
              <Text style={styles.dupGroupHeader}>
                Phone: {group.phone} ({group.customers.length} matches)
              </Text>
              {group.customers.map((c) => (
                <CustomerCard
                  key={c.id}
                  customer={c}
                  showBalance={canSellCredit}
                  onPress={handleOpenLedger}
                  onEdit={canEditCustomer ? handleOpenEdit : undefined}
                />
              ))}
            </View>
          )}
        />
      ) : (
        <FlatList
          data={customers}
          keyExtractor={keyExtractor}
          renderItem={renderCustomerItem}
          contentContainerStyle={styles.listContent}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={5}
          removeClippedSubviews={true}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              tintColor={theme.colors.brand.primary}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyTitle}>No Customers in Ledger</Text>
              <Text style={styles.emptySubtitle}>
                {searchQuery
                  ? `No customers match "${searchQuery}". Check the phone or spelling.`
                  : 'Your Udhaar Khata is empty. Add regular customers to manage credit sales and track repayments.'}
              </Text>

              {!searchQuery ? (
                <View style={styles.emptyActionRow}>
                  <TouchableOpacity
                    style={styles.emptyPrimaryBtn}
                    onPress={handleOpenCreate}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.emptyPrimaryBtnText}>+ Add First Customer</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.emptySecondaryBtn, isSeeding && { opacity: 0.6 }]}
                    onPress={handleSeedSamples}
                    disabled={isSeeding}
                    activeOpacity={0.85}
                  >
                    {isSeeding ? (
                      <ActivityIndicator size="small" color={theme.colors.brand.primary} />
                    ) : (
                      <Text style={styles.emptySecondaryBtnText}>
                        + Add Sample Customers
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          }
        />
      )}

      {/* Floating Action Button (FAB) */}
      <TouchableOpacity
        style={styles.fabButton}
        onPress={handleOpenCreate}
        activeOpacity={0.88}
      >
        <Ionicons name="person-add" size={18} color="#FFFFFF" style={{ marginRight: 4 }} />
        <Text style={styles.fabText}>Add Customer</Text>
      </TouchableOpacity>

      {/* Add / Edit Form Modal */}
      <CustomerFormModal
        visible={modalVisible}
        customerToEdit={selectedCustomer}
        onClose={handleCloseModal}
        onSubmitCreate={createCustomer}
        onSubmitUpdate={updateCustomer}
        onDelete={deleteCustomer}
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
    marginRight: 12,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  backButtonText: {
    fontSize: 14,
    fontWeight: '500',
    color: theme.colors.text.primary,
  },
  dupToggleBtn: {
    marginTop: 8,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  dupToggleBtnActive: {
    backgroundColor: theme.colors.brand.primary,
    borderColor: theme.colors.brand.primary,
  },
  dupToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  dupToggleTextActive: {
    color: '#FFFFFF',
  },
  dupGroupBox: {
    marginBottom: 14,
  },
  dupGroupHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
    marginBottom: 6,
    marginLeft: 4,
  },
  headerTitleGroup: {
    flex: 1,
    marginRight: 12,
  },
  headerTitle: {
    fontFamily: theme.typography.fontFamily.bold,
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  headerSubtitle: {
    fontSize: 12,
    color: theme.colors.text.secondary,
  },
  addButton: {
    flexShrink: 0,
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: theme.radii.md,
  },
  addButtonText: {
    color: theme.colors.text.inverse,
    fontSize: 13,
    fontWeight: '500',
  },
  summaryCard: {
    backgroundColor: theme.colors.surface.card,
    margin: 16,
    marginBottom: 8,
    borderRadius: theme.radii.card,
    padding: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    ...theme.hairlines.card,
    ...theme.shadows.card,
  },
  summaryLeft: {
    flex: 1,
  },
  summaryLabel: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.text.secondary,
    marginBottom: 4,
  },
  summaryAmount: {
    fontSize: 24,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    color: theme.colors.text.primary,
  },
  summaryRight: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: theme.radii.pill,
  },
  customerCountBadge: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  searchSection: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  searchInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: theme.radii.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  searchLensLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.muted,
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: theme.colors.text.primary,
    padding: 0,
  },
  clearSearchBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  clearSearchText: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    fontWeight: '600',
  },
  errorBanner: {
    margin: 16,
    padding: 12,
    backgroundColor: '#FEF2F2',
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  errorText: {
    color: '#991B1B',
    fontSize: 13,
    fontWeight: '500',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 40,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: theme.colors.text.secondary,
  },
  listContent: {
    padding: 16,
    paddingBottom: 90,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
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
  emptyActionRow: {
    marginTop: 20,
    width: '100%',
    alignItems: 'center',
    gap: 12,
  },
  emptyPrimaryBtn: {
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: theme.radii.md,
    width: '100%',
    alignItems: 'center',
  },
  emptyPrimaryBtnText: {
    color: theme.colors.text.inverse,
    fontSize: 14,
    fontWeight: '500',
  },
  emptySecondaryBtn: {
    backgroundColor: theme.colors.surface.input,
    ...theme.hairlines.button,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: theme.radii.md,
    width: '100%',
    alignItems: 'center',
  },
  emptySecondaryBtnText: {
    color: theme.colors.text.primary,
    fontSize: 13,
    fontWeight: '500',
  },
  fabButton: {
    position: 'absolute',
    bottom: 88,
    right: 20,
    backgroundColor: theme.colors.brand.primary,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: theme.radii.pill,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    ...theme.shadows.cardHover,
    zIndex: 99,
  },
  fabIcon: {
    color: theme.colors.text.inverse,
    fontSize: 20,
    fontWeight: '500',
    marginRight: 6,
    lineHeight: 22,
  },
  fabText: {
    color: theme.colors.text.inverse,
    fontSize: 14,
    fontWeight: '700',
  },
});
