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
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { StockRequestService } from '../../services/stock-request.service';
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
                        <TouchableOpacity
                          style={styles.approveBtn}
                          onPress={() => handleDecision(req, 'APPROVED')}
                          disabled={isBusy}
                          activeOpacity={0.8}
                        >
                          {isBusy ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <Text style={styles.approveText}>Approve & Apply Stock</Text>
                          )}
                        </TouchableOpacity>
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
});
