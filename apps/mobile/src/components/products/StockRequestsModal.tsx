import { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Modal,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  TextInput,
  Image,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { StockRequestService } from '../../services/stock-request.service';
import { ProductService } from '../../services/product.service';
import {
  listActiveSuppliers,
  pickAndPersistBillImage,
} from '../../services/stock-purchase-analytics';
import { runSyncCycle } from '../../services/sync.service';
import { useSessionStore } from '../../store/session.store';
import { useCan } from '../../hooks/useCan';
import type { StockRequestRow } from '../../db/repositories/interfaces/stock-request.interface';

interface StockRequestsModalProps {
  visible: boolean;
  onClose: () => void;
  onUpdated?: () => void;
}

export function StockRequestsModal({ visible, onClose, onUpdated }: StockRequestsModalProps) {
  const [requests, setRequests] = useState<StockRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [editingReq, setEditingReq] = useState<StockRequestRow | null>(null);
  const [costPriceRupees, setCostPriceRupees] = useState('');
  const [sellingPriceRupees, setSellingPriceRupees] = useState('');
  const [currentProductPricePaise, setCurrentProductPricePaise] = useState<number>(0);
  const [supplierName, setSupplierName] = useState('');
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [billImageUri, setBillImageUri] = useState<string | null>(null);
  const [approvedQty, setApprovedQty] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [paidNowRupees, setPaidNowRupees] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'UPI' | 'BANK'>('CASH');

  const user = useSessionStore((state) => state.user);
  const isOwner = useCan('approve_stock');

  const loadRequests = useCallback(async () => {
    try {
      setLoading(true);
      const db = await getDatabase();
      const service = new StockRequestService(db);
      const list = await service.listRequests();
      setRequests(list);
    } catch {
      // Handled silently
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      loadRequests();
      runSyncCycle()
        .then((res) => {
          if (res.pulled > 0) loadRequests();
        })
        .catch(() => {});
    }
  }, [visible, loadRequests]);

  const handleOpenEditApprove = async (req: StockRequestRow) => {
    setEditingReq(req);
    setCostPriceRupees('');
    setSellingPriceRupees('');
    setCurrentProductPricePaise(0);
    setSupplierName('');
    setSelectedSupplierId(null);
    setBillImageUri(null);
    setApprovedQty(String(Number((Math.abs(req.delta_milli) / 1000).toFixed(3))));
    setInvoiceNo('');
    setPaidNowRupees('0');
    setPaymentMethod('CASH');
    try {
      const db = await getDatabase();
      const [prod, sups] = await Promise.all([
        db.products.findById(req.product_id),
        listActiveSuppliers(db),
      ]);
      if (prod) {
        setCurrentProductPricePaise(prod.price_paise);
        setSellingPriceRupees(String(Number((prod.price_paise / 100).toFixed(2))));
      }
      setSuppliers(sups);
    } catch {
      // ignore
    }
  };

  const handleSaveAndApprove = async () => {
    if (!isOwner || !editingReq) return;
    const costText = costPriceRupees.trim();
    if (costText && !/^\d+(\.\d{1,2})?$/.test(costText)) {
      Alert.alert('Invalid Cost Price', 'Enter total cost price in rupees (up to 2 decimal places).');
      return;
    }
    const sellText = sellingPriceRupees.trim();
    if (sellText && (!/^\d+(\.\d{1,2})?$/.test(sellText) || Number(sellText) <= 0)) {
      Alert.alert('Invalid Selling Price', 'Enter a valid selling price greater than 0.');
      return;
    }

    const qtyText = approvedQty.trim();
    if (!/^\d+(\.\d{1,3})?$/.test(qtyText) || Number(qtyText) <= 0) {
      Alert.alert('Invalid Received Quantity', 'Enter the final quantity the owner approves, up to 3 decimal places.');
      return;
    }
    const approvedQtyMilli = Math.round(Number(qtyText) * 1000) * (editingReq.delta_milli < 0 ? -1 : 1);
    const paidText = paidNowRupees.trim();
    if (paidText && !/^\d+(\.\d{1,2})?$/.test(paidText)) {
      Alert.alert('Invalid Payment', 'Enter the amount paid now in rupees (up to 2 decimal places).');
      return;
    }

    const purchaseTotalPaise = costText && Number(costText) > 0 ? Math.round(Number(costText) * 100) : undefined;
    const newSellingPricePaise = sellText ? Math.round(Number(sellText) * 100) : undefined;
    const paidNowPaise = paidText ? Math.round(Number(paidText) * 100) : 0;
    if (purchaseTotalPaise === undefined && (paidNowPaise > 0 || invoiceNo.trim() || billImageUri || selectedSupplierId || supplierName.trim())) {
      Alert.alert('Purchase Total Required', 'Enter the bill total to save supplier, payment, invoice, or bill details.');
      return;
    }
    if (purchaseTotalPaise !== undefined && paidNowPaise > purchaseTotalPaise) {
      Alert.alert('Payment Exceeds Bill', 'Amount paid now cannot be greater than the purchase total.');
      return;
    }
    if (purchaseTotalPaise !== undefined && !selectedSupplierId && !supplierName.trim()) {
      Alert.alert('Supplier Required', 'Select or enter the supplier for this purchase.');
      return;
    }
    if (purchaseTotalPaise !== undefined && paidNowPaise > 0 && !paymentMethod) {
      Alert.alert('Payment Method Required', 'Choose how the supplier was paid.');
      return;
    }

    try {
      setProcessingId(editingReq.id);
      const db = await getDatabase();
      const service = new StockRequestService(db);
      await service.decideRequest({
        request: editingReq,
        decision: 'APPROVED',
        reviewedBy: user?.id || 'owner',
        approvedDeltaMilli: approvedQtyMilli,
        ...(purchaseTotalPaise !== undefined && editingReq.delta_milli > 0 ? {
          purchase: {
            productName: editingReq.product_name || 'Product',
            supplierId: selectedSupplierId,
            supplierName,
            totalPaise: purchaseTotalPaise,
            invoiceNo,
            paidNowPaise,
            paymentMethod: paidNowPaise > 0 ? paymentMethod : null,
            billImageUri,
          },
        } : {}),
      });
      if (newSellingPricePaise && newSellingPricePaise !== currentProductPricePaise) {
        await new ProductService(db).updateProduct(editingReq.product_id, { price_paise: newSellingPricePaise });
      }

      setEditingReq(null);
      await loadRequests();
      onUpdated?.();
      runSyncCycle().catch(() => {});
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not approve request');
    } finally {
      setProcessingId(null);
    }
  };

  const handleDecision = async (req: StockRequestRow, decision: 'APPROVED' | 'REJECTED') => {
    if (!isOwner) return;

    try {
      setProcessingId(req.id);
      const db = await getDatabase();
      const service = new StockRequestService(db);
      await service.decideRequest({
        request: req,
        decision,
        reviewedBy: user?.id || 'owner',
      });
      await loadRequests();
      onUpdated?.();
      runSyncCycle().catch(() => {});
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not process request');
    } finally {
      setProcessingId(null);
    }
  };

  const formatDelta = (req: StockRequestRow): string => {
    const sign = req.delta_milli > 0 ? '+' : '-';
    const absBase = Math.abs(req.delta_milli);
    const unit = req.product_unit || 'pc';
    const baseStr = `${Number((absBase / 1000).toFixed(3))} ${unit}`;
    if (
      req.entry_unit_name &&
      req.entry_qty_milli &&
      req.entry_factor_milli &&
      req.entry_factor_milli > 1000
    ) {
      const entryStr = `${Number((req.entry_qty_milli / 1000).toFixed(3))} ${req.entry_unit_name}`;
      return `${sign}${entryStr} (${baseStr})`;
    }
    return `${sign}${baseStr}`;
  };

  const pendingCount = requests.filter((r) => r.status === 'PENDING').length;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Stock Requests</Text>
              <Text style={styles.subtitle}>
                {pendingCount} pending approval{pendingCount === 1 ? '' : 's'}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={theme.colors.brand.primary} />
            </View>
          ) : requests.length === 0 ? (
            <View style={styles.center}>
              <Text style={styles.emptyTitle}>No stock requests yet</Text>
              <Text style={styles.emptySub}>
                When staff submit stock additions or damage reports, they appear here for approval.
              </Text>
            </View>
          ) : (
            <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
              {requests.map((req) => {
                const isPending = req.status === 'PENDING';
                const isBusy = processingId === req.id;

                return (
                  <View
                    key={req.id}
                    style={[styles.card, isPending && styles.cardPending]}
                  >
                    <View style={styles.cardTop}>
                      <View style={styles.cardTitleWrap}>
                        <Text style={styles.productName} numberOfLines={1}>
                          {req.product_name || 'Product'}
                        </Text>
                        <Text style={styles.metaText}>
                          By {req.requested_by_name || 'Staff'} · {req.reason}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.deltaPill,
                          req.delta_milli > 0 ? styles.deltaPositive : styles.deltaNegative,
                        ]}
                      >
                        <Text
                          style={[
                            styles.deltaText,
                            req.delta_milli > 0 ? styles.deltaTextPos : styles.deltaTextNeg,
                          ]}
                        >
                          {formatDelta(req)}
                        </Text>
                      </View>
                    </View>

                    {req.note ? <Text style={styles.noteText}>"{req.note}"</Text> : null}

                    {isPending && isOwner ? (
                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          onPress={() => handleDecision(req, 'REJECTED')}
                          disabled={isBusy}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.rejectText}>Reject</Text>
                        </TouchableOpacity>
                        {req.delta_milli > 0 ? (
                          <TouchableOpacity
                            style={styles.approveBtn}
                            onPress={() => handleOpenEditApprove(req)}
                            disabled={isBusy}
                            activeOpacity={0.8}
                          >
                            {isBusy ? (
                              <ActivityIndicator size="small" color="#FFFFFF" />
                            ) : (
                              <Text style={styles.approveText}>Add Bill & Approve</Text>
                            )}
                          </TouchableOpacity>
                        ) : (
                          <TouchableOpacity
                            style={styles.approveBtn}
                            onPress={() => handleDecision(req, 'APPROVED')}
                            disabled={isBusy}
                            activeOpacity={0.8}
                          >
                            {isBusy ? (
                              <ActivityIndicator size="small" color="#FFFFFF" />
                            ) : (
                              <Text style={styles.approveText}>Approve & Apply</Text>
                            )}
                          </TouchableOpacity>
                        )}
                      </View>
                    ) : (
                      <View style={styles.statusRow}>
                        <Text
                          style={[
                            styles.statusBadge,
                            req.status === 'APPROVED'
                              ? styles.statusApproved
                              : req.status === 'REJECTED'
                                ? styles.statusRejected
                                : styles.statusPending,
                          ]}
                        >
                          {req.status}
                        </Text>
                      </View>
                    )}
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>

      <Modal
        visible={!!editingReq}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingReq(null)}
      >
        <View style={styles.overlay}>
          <View style={[styles.sheet, { maxHeight: '90%' }]}>
            <View style={styles.header}>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>Approve Stock & Add Bill</Text>
                <Text style={styles.subtitle} numberOfLines={1}>
                  {editingReq?.product_name || 'Product'} · {editingReq ? formatDelta(editingReq) : ''}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setEditingReq(null)}
                style={styles.closeBtn}
                disabled={!!processingId}
              >
                <Text style={styles.closeBtnText}>Back</Text>
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
              <Text style={styles.editLabel}>Owner-confirmed received quantity ({editingReq?.product_unit || 'unit'})</Text>
              <TextInput
                style={styles.editInput}
                value={approvedQty}
                onChangeText={setApprovedQty}
                keyboardType="decimal-pad"
                placeholder="Quantity actually received"
              />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.editLabel}>Total Cost Price (₹)</Text>
                  <TextInput
                    style={styles.editInput}
                    value={costPriceRupees}
                    onChangeText={setCostPriceRupees}
                    keyboardType="decimal-pad"
                    placeholder="e.g. 1850"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.editLabel}>Selling Price (₹/{editingReq?.product_unit || 'pc'})</Text>
                  <TextInput
                    style={styles.editInput}
                    value={sellingPriceRupees}
                    onChangeText={setSellingPriceRupees}
                    keyboardType="decimal-pad"
                    placeholder="Selling price"
                  />
                </View>
              </View>

              <Text style={styles.editLabel}>Supplier (required when purchase cost is entered)</Text>
              {suppliers.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, paddingBottom: 6 }}
                >
                  {suppliers.map((sup) => {
                    const active = selectedSupplierId === sup.id;
                    return (
                      <TouchableOpacity
                        key={sup.id}
                        style={[styles.supChip, active && styles.supChipActive]}
                        onPress={() => {
                          if (active) {
                            setSelectedSupplierId(null);
                            setSupplierName('');
                          } else {
                            setSelectedSupplierId(sup.id);
                            setSupplierName(sup.name);
                          }
                        }}
                      >
                        <Text style={[styles.supChipText, active && styles.supChipTextActive]}>
                          {sup.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              ) : null}
              <TextInput
                style={styles.editInput}
                value={supplierName}
                onChangeText={(txt) => {
                  setSupplierName(txt);
                  setSelectedSupplierId(null);
                }}
                placeholder="Type seller / supplier name"
                placeholderTextColor={theme.colors.text.muted}
              />

              <Text style={styles.editLabel}>Invoice number (optional)</Text>
              <TextInput style={styles.editInput} value={invoiceNo} onChangeText={setInvoiceNo} placeholder="Invoice / bill number" />

              <Text style={styles.editLabel}>Amount paid now (₹); rest stays payable</Text>
              <TextInput
                style={styles.editInput}
                value={paidNowRupees}
                onChangeText={setPaidNowRupees}
                keyboardType="decimal-pad"
                placeholder="0 for full credit"
              />
              {Number(paidNowRupees || 0) > 0 ? (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                  {(['CASH', 'UPI', 'BANK'] as const).map((method) => (
                    <TouchableOpacity
                      key={method}
                      style={[styles.supChip, paymentMethod === method && styles.supChipActive]}
                      onPress={() => setPaymentMethod(method)}
                    >
                      <Text style={[styles.supChipText, paymentMethod === method && styles.supChipTextActive]}>{method}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
              {Number(costPriceRupees || 0) >= Number(paidNowRupees || 0) ? (
                <Text style={styles.subtitle}>Due after approval: ₹{(Number(costPriceRupees || 0) - Number(paidNowRupees || 0)).toFixed(2)}</Text>
              ) : null}

              <Text style={styles.editLabel}>Purchase Bill Image (optional)</Text>
              {billImageUri ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Image
                    source={{ uri: billImageUri }}
                    style={{ width: 64, height: 64, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1' }}
                  />
                  <TouchableOpacity
                    style={[styles.supChip, { flex: 1, alignItems: 'center', paddingVertical: 10 }]}
                    onPress={async () => {
                      const saved = await pickAndPersistBillImage('camera');
                      if (saved) setBillImageUri(saved);
                    }}
                  >
                    <Text style={styles.supChipText}>Retake</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.rejectBtn, { paddingVertical: 10 }]}
                    onPress={() => setBillImageUri(null)}
                  >
                    <Text style={styles.rejectText}>Remove</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    style={[styles.supChip, { flex: 1, alignItems: 'center', paddingVertical: 11 }]}
                    onPress={async () => {
                      const saved = await pickAndPersistBillImage('camera');
                      if (saved) setBillImageUri(saved);
                    }}
                  >
                    <Text style={styles.supChipText}>Camera</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.supChip, { flex: 1, alignItems: 'center', paddingVertical: 11 }]}
                    onPress={async () => {
                      const saved = await pickAndPersistBillImage('gallery');
                      if (saved) setBillImageUri(saved);
                    }}
                  >
                    <Text style={styles.supChipText}>Upload from Gallery</Text>
                  </TouchableOpacity>
                </View>
              )}

              <TouchableOpacity
                style={[styles.approveBtn, { marginTop: 14, paddingVertical: 13 }]}
                onPress={handleSaveAndApprove}
                disabled={!!processingId}
                activeOpacity={0.85}
              >
                {processingId ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.approveText}>Approve & Apply Stock</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(28, 25, 23, 0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: theme.colors.surface.background,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '85%',
    minHeight: '45%',
    paddingTop: 18,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.surface.border,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  subtitle: {
    fontSize: 13,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  closeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: theme.colors.surface.input,
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  center: {
    padding: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  emptySub: {
    fontSize: 13,
    color: theme.colors.text.muted,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  list: {
    flex: 1,
  },
  listContent: {
    padding: 16,
    gap: 12,
    paddingBottom: 32,
  },
  card: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
  },
  cardPending: {
    borderColor: '#F59E0B',
    borderWidth: 1.5,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  cardTitleWrap: {
    flex: 1,
  },
  productName: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  metaText: {
    fontSize: 12,
    color: theme.colors.text.muted,
    marginTop: 3,
  },
  deltaPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  deltaPositive: {
    backgroundColor: '#FFEDD5',
  },
  deltaNegative: {
    backgroundColor: '#FEE2E2',
  },
  deltaText: {
    fontSize: 13,
    fontWeight: '700',
  },
  deltaTextPos: {
    color: '#14532D',
  },
  deltaTextNeg: {
    color: '#B91C1C',
  },
  noteText: {
    fontSize: 13,
    color: theme.colors.text.secondary,
    fontStyle: 'italic',
    marginTop: 8,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  rejectBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rejectText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B91C1C',
  },
  approveBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: theme.colors.brand.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  approveText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  statusRow: {
    marginTop: 10,
    flexDirection: 'row',
  },
  statusBadge: {
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  statusApproved: {
    backgroundColor: '#FFEDD5',
    color: '#14532D',
  },
  statusRejected: {
    backgroundColor: '#FEE2E2',
    color: '#B91C1C',
  },
  statusPending: {
    backgroundColor: '#FEF3C7',
    color: '#B45309',
  },
  editLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.text.secondary,
    marginTop: 6,
    marginBottom: 4,
  },
  editInput: {
    borderWidth: 1,
    borderColor: theme.colors.surface.border,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: theme.colors.text.primary,
  },
  supChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  supChipActive: {
    backgroundColor: '#EEF2FF',
    borderColor: theme.colors.brand.primary,
  },
  supChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  supChipTextActive: {
    color: theme.colors.brand.primaryDark,
  },
});
