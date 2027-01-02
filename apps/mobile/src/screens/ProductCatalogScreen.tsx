import { useState, useCallback, useEffect } from 'react';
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
import { useProducts } from '../hooks/useProducts';
import { useCan } from '../hooks/useCan';
import { ProductCard } from '../components/products/ProductCard';
import { ProductFormModal } from '../components/products/ProductFormModal';
import { StockSheetModal } from '../components/products/StockSheetModal';
import { runSyncCycle } from '../services/sync.service';
import { Ionicons } from '@expo/vector-icons';
import type { ProductWithStock } from '../db/repositories/interfaces/product.interface';

interface ProductCatalogScreenProps {
  refreshToken?: number;
  onBack?: () => void;
  onOpenAccount?: () => void;
}

export function ProductCatalogScreen({ onBack, onOpenAccount, refreshToken = 0 }: ProductCatalogScreenProps) {
  const {
    products,
    loading,
    error,
    searchQuery,
    lowStockOnly,
    setSearchQuery,
    setLowStockOnly,
    refresh,
    createProduct,
    updateProduct,
    deleteProduct,
    seedSampleProducts,
  } = useProducts();

  const canCreateProduct = useCan('PRODUCT_CREATE');
  const canEditProduct = useCan('PRODUCT_PATCH');

  const [modalVisible, setModalVisible] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<ProductWithStock | null>(null);
  const [stockModalVisible, setStockModalVisible] = useState(false);
  const [stockModalProduct, setStockModalProduct] = useState<ProductWithStock | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);

  const handleOpenCreate = useCallback(() => {
    setSelectedProduct(null);
    setModalVisible(true);
  }, []);

  const handleOpenEdit = useCallback((product: ProductWithStock) => {
    setSelectedProduct(product);
    setModalVisible(true);
  }, []);

  const handleCloseModal = useCallback(() => {
    setModalVisible(false);
    setSelectedProduct(null);
  }, []);

  const handleOpenStockModal = useCallback((product: ProductWithStock) => {
    setStockModalProduct(product);
    setStockModalVisible(true);
  }, []);

  const handleCloseStockModal = useCallback(() => {
    setStockModalVisible(false);
    setStockModalProduct(null);
  }, []);

  const handleStockSuccess = useCallback(() => {
    refresh();
    runSyncCycle().catch(() => {});
  }, [refresh]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await runSyncCycle().catch(() => {});
    await refresh();
    setIsRefreshing(false);
  }, [refresh]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshToken]);

  const handleSeedSamples = useCallback(async () => {
    if (isSeeding) return;
    setIsSeeding(true);
    try {
      await seedSampleProducts();
      runSyncCycle().catch(() => {});
    } finally {
      setIsSeeding(false);
    }
  }, [isSeeding, seedSampleProducts]);

  const renderProductItem = useCallback(
    ({ item }: { item: ProductWithStock }) => (
      <ProductCard
        product={item}
        onEdit={canEditProduct ? handleOpenEdit : undefined}
        onManageStock={handleOpenStockModal}
      />
    ),
    [canEditProduct, handleOpenEdit, handleOpenStockModal],
  );

  const keyExtractor = useCallback((item: ProductWithStock) => item.id, []);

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
          <Text style={styles.headerTitle} numberOfLines={1}>Products & Inventory</Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>Products & Stock Inventory</Text>
        </View>
        {onOpenAccount ? (
          <TouchableOpacity
            onPress={onOpenAccount}
            accessibilityLabel="Open staff profile and settings"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: theme.colors.surface.input,
              borderWidth: 1,
              borderColor: theme.colors.surface.border,
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Ionicons name="person-outline" size={20} color={theme.colors.text.primary} />
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Search Input Bar */}
      <View style={styles.searchSection}>
        <View style={styles.searchInputContainer}>
          <Ionicons name="search" size={18} color={theme.colors.text.muted} style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search by name or barcode..."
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

        {/* Filter Pills */}
        <View style={styles.filterRow}>
          <TouchableOpacity
            style={[styles.filterPill, !lowStockOnly && styles.filterPillActive]}
            onPress={() => setLowStockOnly(false)}
            activeOpacity={0.8}
          >
            <Text style={[styles.filterPillText, !lowStockOnly && styles.filterPillTextActive]}>
              All ({products.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.filterPill, lowStockOnly && styles.filterPillActiveLow]}
            onPress={() => setLowStockOnly(true)}
            activeOpacity={0.8}
          >
            <Text style={[styles.filterPillText, lowStockOnly && styles.filterPillTextActiveLow]}>
              Low Stock Only
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Error Banner */}
      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {/* Product List */}
      {loading && products.length === 0 ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={theme.colors.brand.primary} />
          <Text style={styles.loadingText}>Loading inventory...</Text>
        </View>
      ) : (
        <FlatList
          data={products}
          keyExtractor={keyExtractor}
          renderItem={renderProductItem}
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
              <Text style={styles.emptyTitle}>No Products Found</Text>
              <Text style={styles.emptySubtitle}>
                {searchQuery
                  ? `No items match "${searchQuery}". Check the spelling or add a new product.`
                  : lowStockOnly
                    ? 'Great! All products have healthy stock levels.'
                    : 'Your store inventory is empty. Add products to track stock, pricing, and fast checkout.'}
              </Text>

              {!searchQuery && !lowStockOnly ? (
                <View style={styles.emptyActionRow}>
                  <TouchableOpacity
                    style={styles.emptyPrimaryBtn}
                    onPress={handleOpenCreate}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.emptyPrimaryBtnText}>+ Add First Product</Text>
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
                        + Add Sample Store Items
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          }
        />
      )}

      {/* Floating Action Button (FAB) - Owner only */}
      {canCreateProduct ? (
        <TouchableOpacity
          style={styles.fabButton}
          onPress={handleOpenCreate}
          activeOpacity={0.88}
        >
          <Ionicons name="add" size={20} color="#FFFFFF" style={{ marginRight: 4 }} />
          <Text style={styles.fabText}>Add Product</Text>
        </TouchableOpacity>
      ) : null}

      {/* Add / Edit Form Modal */}
      <ProductFormModal
        visible={modalVisible}
        productToEdit={selectedProduct}
        onClose={handleCloseModal}
        onSubmitCreate={createProduct}
        onSubmitUpdate={updateProduct}
        onDelete={deleteProduct}
      />

      {/* Stock Management Sheet Modal (Stock-In & Physical Count) */}
      <StockSheetModal
        visible={stockModalVisible}
        product={stockModalProduct}
        onClose={handleCloseStockModal}
        onSuccess={handleStockSuccess}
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
  headerTitleGroup: {
    flex: 1,
    minWidth: 0,
    marginRight: 8,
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
  searchSection: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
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
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    marginBottom: 4,
  },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: theme.radii.pill,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterPillActive: {
    backgroundColor: theme.colors.brand.primaryLight,
    borderColor: theme.colors.brand.primary,
  },
  filterPillActiveLow: {
    backgroundColor: '#FEF2F2',
    borderColor: theme.colors.status.lowStock,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '400',
    color: theme.colors.text.secondary,
  },
  filterPillTextActive: {
    color: theme.colors.brand.primaryDark,
    fontWeight: '500',
  },
  filterPillTextActiveLow: {
    color: theme.colors.status.lowStock,
    fontWeight: '700',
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
    paddingHorizontal: 16,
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
    elevation: 6,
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
