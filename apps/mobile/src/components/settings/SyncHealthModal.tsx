import { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Modal,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { SettingsService, type SyncHealthReport } from '../../services/settings.service';
import {
  checkServerHealth,
  measureHealthRtt,
  getDeviceHealthDiagnostics,
  type HealthRttSummary,
  type DeviceHealthDiagnostics,
} from '../../api/health.api';
import { runSyncCycle, formatSyncReason, getRecentSyncRuns, type SyncRunLog } from '../../services/sync.service';
import { useSessionStore } from '../../store/session.store';

interface SyncHealthModalProps {
  visible: boolean;
  onClose: () => void;
  onSynced?: () => void;
}

/**
 * SyncHealthModal (§FE-11)
 *
 * Displays device UUID, sync cursor, outbox queue state (which items are pending),
 * manual Sync Now trigger, and connectivity ping.
 * Acceptance Rule: Zero emojis, zero SQL outside src/db.
 */
export function SyncHealthModal({ visible, onClose, onSynced }: SyncHealthModalProps) {
  const [report, setReport] = useState<SyncHealthReport | null>(null);
  const [pingStatus, setPingStatus] = useState<string>('Not checked');
  const [rttSummary, setRttSummary] = useState<HealthRttSummary | null>(null);
  const [deviceHealth, setDeviceHealth] = useState<DeviceHealthDiagnostics | null>(null);
  const [syncRuns, setSyncRuns] = useState<SyncRunLog[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isPinging, setIsPinging] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [heldOpIds, setHeldOpIds] = useState<Record<string, boolean>>({});
  const conflictNotices = useSessionStore((state) => state.conflictNotices);
  const clearConflictNotices = useSessionStore((state) => state.clearConflictNotices);
  const sessionExpired = useSessionStore((state) => state.sessionExpired);

  const handleRetryOp = async (opId: string) => {
    const db = await getDatabase();
    await db.outbox.retryRejected(opId);
    await loadData();
    onSynced?.();
  };

  const handleDiscardOp = async (opId: string) => {
    const db = await getDatabase();
    await db.outbox.deleteByOpId(opId);
    await loadData();
    onSynced?.();
  };

  const loadData = async () => {
    try {
      setIsLoading(true);
      const db = await getDatabase();
      const service = new SettingsService(db);
      const data = await service.getSyncHealthReport();
      setReport(data);
      setSyncRuns(getRecentSyncRuns());
      const now = Date.now();
      const initialHeld: Record<string, boolean> = {};
      for (const op of data.pendingOps) {
        if (op.next_retry_at && op.next_retry_at > now + 60_000) {
          initialHeld[op.op_id] = true;
        }
      }
      setHeldOpIds(initialHeld);
    } catch (err: any) {
      setSyncMessage(err?.message || 'Unable to load outbox queue.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (visible) {
      setSyncMessage(null);
      loadData();
    }
  }, [visible]);

  const handleToggleVerifyOp = async (opId: string) => {
    const nextHold = !heldOpIds[opId];
    setHeldOpIds((prev) => ({ ...prev, [opId]: nextHold }));
    try {
      const db = await getDatabase();
      await db.outbox.setHoldState(opId, nextHold);
    } catch {
      // Revert on failure
      setHeldOpIds((prev) => ({ ...prev, [opId]: !nextHold }));
    }
  };

  const handlePing = async () => {
    setIsPinging(true);
    setPingStatus('Running 20x RTT & device check...');
    try {
      const serverUrl = report?.serverUrl || useSessionStore.getState().serverUrl;
      const [res, rtt, dev] = await Promise.all([
        checkServerHealth(serverUrl),
        measureHealthRtt(serverUrl, 20),
        getDeviceHealthDiagnostics(serverUrl),
      ]);
      setRttSummary(rtt);
      setDeviceHealth(dev);
      if (res.ok) {
        setPingStatus(`Online (${res.latencyMs}ms)`);
      } else {
        setPingStatus('Offline (Unreachable)');
      }
    } catch {
      setPingStatus('Network Failure');
    } finally {
      setIsPinging(false);
    }
  };

  const handleSyncNow = async () => {
    setIsSyncing(true);
    setSyncMessage(null);
    try {
      const res = await runSyncCycle();
      await loadData();
      onSynced?.();
      if (res.ok) {
        setSyncMessage(`Synced: ${res.pushed} pushed, ${res.pulled} pulled${res.rejected > 0 ? `, ${res.rejected} rejected` : ''}.`);
      } else {
        setSyncMessage(res.error || 'Sync failed — check internet connection.');
      }
    } catch (err: any) {
      await loadData();
      setSyncMessage(err?.message || 'Sync failed.');
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Sync & Outbox Queue</Text>
              <Text style={styles.subtitle}>Pending changes waiting to sync</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          {isLoading ? (
            <View style={styles.centerContainer}>
              <ActivityIndicator size="large" color={theme.colors.brand.primary} />
            </View>
          ) : (
            <ScrollView style={styles.scrollArea} contentContainerStyle={styles.scrollContent}>
              {sessionExpired ? (
                <View
                  style={[
                    styles.card,
                    { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5', borderWidth: 1 },
                  ]}
                >
                  <Text style={[styles.cardHeading, { color: '#991B1B' }]}>
                    SESSION EXPIRED (401)
                  </Text>
                  <Text style={{ fontSize: 13, color: '#7F1D1D', lineHeight: 18 }}>
                    Your login session is no longer valid on the server. Go to Settings → Log Out
                    and Log In again to resume cloud sync. Your offline data and pending queue are safe.
                  </Text>
                </View>
              ) : null}

              {/* Server & Connectivity Box */}
              <View style={styles.card}>
                <Text style={styles.cardHeading}>BACKEND CONNECTIVITY</Text>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Ping Status</Text>
                  <Text style={styles.infoValue}>{pingStatus}</Text>
                </View>
                {rttSummary ? (
                  <View style={styles.infoRow}>
                    <Text style={styles.infoLabel}>20x /health RTT</Text>
                    <Text style={styles.infoValue}>
                      Median {rttSummary.medianMs}ms · Worst {rttSummary.worstMs}ms ({rttSummary.okCount}/{rttSummary.totalCount})
                    </Text>
                  </View>
                ) : null}
                {deviceHealth ? (
                  <>
                    <View style={styles.infoRow}>
                      <Text style={styles.infoLabel}>Standby / Network</Text>
                      <Text style={styles.infoValue}>
                        {deviceHealth.standbyBucket} · {deviceHealth.connectionType}
                        {deviceHealth.isMetered === true ? ' (Metered)' : deviceHealth.isMetered === false ? ' (Unmetered)' : ''}
                      </Text>
                    </View>
                    <View style={styles.infoRow}>
                      <Text style={styles.infoLabel}>DNS Lookup</Text>
                      <Text style={styles.infoValue}>
                        {deviceHealth.dnsMs !== null && deviceHealth.dnsMs >= 0
                          ? `${deviceHealth.dnsMs.toFixed(1)}ms`
                          : 'Unavailable'}
                      </Text>
                    </View>
                  </>
                ) : null}
                <TouchableOpacity
                  style={styles.pingButton}
                  onPress={handlePing}
                  disabled={isPinging}
                  activeOpacity={0.8}
                >
                  {isPinging ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.pingButtonText}>Test Connection Latency</Text>
                  )}
                </TouchableOpacity>
              </View>

              {/* Sync Engine State */}
              <View style={styles.card}>
                <Text style={styles.cardHeading}>LOCAL SYNC ENGINE</Text>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Device ID</Text>
                  <Text style={styles.monoValue} numberOfLines={1}>
                    {report?.deviceId || 'Unknown'}
                  </Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Last Pull Cursor</Text>
                  <Text style={styles.infoValue}>{report?.cursor ?? 0}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Pending Outbox Ops</Text>
                  <View style={[
                    styles.badge,
                    (report?.pendingCount ?? 0) > 0 ? styles.badgeAmber : styles.badgeGreen
                  ]}>
                    <Text style={[
                      styles.badgeText,
                      (report?.pendingCount ?? 0) > 0 ? styles.badgeTextAmber : styles.badgeTextGreen
                    ]}>
                      {report?.pendingCount ?? 0} Pending
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  style={styles.pingButton}
                  onPress={handleSyncNow}
                  disabled={isSyncing}
                  activeOpacity={0.8}
                >
                  {isSyncing ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.pingButtonText}>Sync Verified Items</Text>
                  )}
                </TouchableOpacity>
                {syncMessage ? (
                  <Text style={styles.syncMessageText}>{syncMessage}</Text>
                ) : null}
              </View>

              {/* Conflict Notices (§FE-16) */}
              {conflictNotices.length > 0 ? (
                <View style={styles.conflictCard}>
                  <View style={styles.conflictHeader}>
                    <Text style={styles.conflictTitle}>
                      Sync Conflicts ({conflictNotices.length})
                    </Text>
                    <TouchableOpacity onPress={clearConflictNotices}>
                      <Text style={styles.conflictDismiss}>Dismiss</Text>
                    </TouchableOpacity>
                  </View>
                  {conflictNotices.map((notice) => (
                    <Text key={`${notice.opId}-${notice.at}`} style={styles.conflictItem}>
                      • {notice.type}: server kept {notice.fields.join(', ')}
                    </Text>
                  ))}
                </View>
              ) : null}

              {/* Outbox Items List */}
              <View style={styles.card}>
                <Text style={styles.cardHeading}>OUTBOX QUEUE ITEMS ({report?.pendingOps.length ?? 0})</Text>
                {report?.pendingOps.length === 0 ? (
                  <Text style={styles.emptyOutboxText}>
                    Outbox is completely empty. All operations synced.
                  </Text>
                ) : (
                  report?.pendingOps.map((op) => {
                    let parsed: any = null;
                    try {
                      parsed = typeof op.payload === 'string' ? JSON.parse(op.payload) : op.payload;
                    } catch {
                      parsed = null;
                    }
                    const prodMap = report.productNames || {};
                    const custMap = report.customerNames || {};
                    const fmtQty = (milli: number, unit: string) => {
                      const val = (milli || 0) / 1000;
                      return `${val % 1 === 0 ? val.toFixed(0) : Number(val.toFixed(3)).toString()} ${unit}`;
                    };

                    const isHeld = !!heldOpIds[op.op_id];
                    const isRejected = op.state === 'REJECTED';

                    return (
                      <View key={op.op_id} style={[styles.opCard, isRejected && styles.opCardRejected]}>
                        <View style={styles.opHeader}>
                          <Text style={styles.opType}>{op.type}</Text>
                          <View style={styles.opHeaderRight}>
                            {isRejected ? (
                              <View style={styles.rejectedBadge}>
                                <Text style={styles.rejectedBadgeText}>Needs attention</Text>
                              </View>
                            ) : (
                              <TouchableOpacity
                                style={[
                                  styles.verifyToggleBtn,
                                  isHeld ? styles.verifyToggleHeld : styles.verifyToggleApproved,
                                ]}
                                onPress={() => handleToggleVerifyOp(op.op_id)}
                                activeOpacity={0.75}
                              >
                                <Text
                                  style={[
                                    styles.verifyToggleText,
                                    isHeld ? styles.verifyToggleTextHeld : styles.verifyToggleTextApproved,
                                  ]}
                                >
                                  {isHeld ? 'Hold (Skip)' : 'Verified · Will Sync'}
                                </Text>
                              </TouchableOpacity>
                            )}
                            <Text style={styles.opSeq}>#{op.local_seq}</Text>
                          </View>
                        </View>

                        {op.type === 'CREATE_SALE' && parsed?.sale ? (
                          <View style={styles.opDetailBox}>
                            <View style={styles.opDetailTopRow}>
                              <Text style={styles.opDetailTitle}>
                                Bill #{parsed.sale.bill_no || String(parsed.sale.id).slice(0, 8).toUpperCase()}
                              </Text>
                              <Text style={styles.opDetailAmount}>
                                ₹{((parsed.sale.total_paise || 0) / 100).toFixed(2)}
                              </Text>
                            </View>
                            <Text style={styles.opDetailMeta}>
                              Customer: {parsed.sale.customer_id ? (custMap[parsed.sale.customer_id] || 'Customer') : 'Walk-in'} · {parsed.sale.payment}
                            </Text>
                            {Array.isArray(parsed.items) && parsed.items.length > 0 ? (
                              <View style={styles.opItemsList}>
                                {parsed.items.map((it: any, idx: number) => {
                                  const prod = prodMap[it.product_id];
                                  const name = prod?.name || `Item ${String(it.product_id).slice(0, 6)}`;
                                  const unit = prod?.unit || 'pc';
                                  return (
                                    <Text key={it.id || idx} style={styles.opItemLine}>
                                      • {name} — {fmtQty(it.qty_milli, unit)} @ ₹{((it.unit_price_paise || 0) / 100).toFixed(2)} = ₹{((it.line_total_paise || 0) / 100).toFixed(2)}
                                    </Text>
                                  );
                                })}
                              </View>
                            ) : null}
                          </View>
                        ) : (op.type === 'UPSERT_PRODUCT' || op.type === 'CREATE_PRODUCT') && parsed ? (
                          <View style={styles.opDetailBox}>
                            <View style={styles.opDetailTopRow}>
                              <Text style={styles.opDetailTitle}>Product: {parsed.name || 'Item'}</Text>
                              <Text style={styles.opDetailAmount}>
                                ₹{((parsed.selling_price_paise || 0) / 100).toFixed(2)}/{parsed.unit || 'pc'}
                              </Text>
                            </View>
                          </View>
                        ) : op.type === 'ADD_STOCK' && parsed ? (
                          <View style={styles.opDetailBox}>
                            <View style={styles.opDetailTopRow}>
                              <Text style={styles.opDetailTitle}>
                                Stock: {prodMap[parsed.product_id]?.name || 'Product'}
                              </Text>
                              <Text style={styles.opDetailAmount}>
                                +{fmtQty(parsed.delta_milli, prodMap[parsed.product_id]?.unit || 'pc')}
                              </Text>
                            </View>
                            <Text style={styles.opDetailMeta}>Reason: {parsed.reason || 'PURCHASE'}</Text>
                          </View>
                        ) : op.type === 'STOCK_COUNT' && parsed ? (
                          <View style={styles.opDetailBox}>
                            <View style={styles.opDetailTopRow}>
                              <Text style={styles.opDetailTitle}>
                                Audit: {prodMap[parsed.productId]?.name || 'Product'}
                              </Text>
                              <Text style={styles.opDetailAmount}>
                                {fmtQty(parsed.countedMilli, prodMap[parsed.productId]?.unit || 'pc')}
                              </Text>
                            </View>
                          </View>
                        ) : op.type === 'RECORD_PAYMENT' && parsed ? (
                          <View style={styles.opDetailBox}>
                            <View style={styles.opDetailTopRow}>
                              <Text style={styles.opDetailTitle}>
                                Udhaar Payment: {custMap[parsed.customer_id] || 'Customer'}
                              </Text>
                              <Text style={styles.opDetailAmount}>
                                ₹{((parsed.amount_paise || 0) / 100).toFixed(2)}
                              </Text>
                            </View>
                            {parsed.ref_id ? <Text style={styles.opDetailMeta}>Note: {parsed.ref_id}</Text> : null}
                          </View>
                        ) : op.type === 'CREATE_EXPENSE' && parsed ? (
                          <View style={styles.opDetailBox}>
                            <View style={styles.opDetailTopRow}>
                              <Text style={styles.opDetailTitle}>{parsed.title || 'Expense'}</Text>
                              <Text style={styles.opDetailAmount}>
                                ₹{((parsed.amount_paise || 0) / 100).toFixed(2)}
                              </Text>
                            </View>
                            <Text style={styles.opDetailMeta}>
                              Category: {parsed.category} · {parsed.payment_mode}
                            </Text>
                          </View>
                        ) : null}

                        <Text style={styles.opAttempts}>Attempts: {op.attempts} · State: {op.state}</Text>
                        {op.last_error ? (
                          <Text style={styles.opError}>
                            {isRejected ? formatSyncReason(op.last_error, parsed) : `Error: ${op.last_error}`}
                          </Text>
                        ) : null}
                        {isRejected ? (
                          <View style={styles.rejectedActions}>
                            <TouchableOpacity
                              style={styles.retryBtn}
                              onPress={() => handleRetryOp(op.op_id)}
                            >
                              <Text style={styles.retryBtnText}>Retry</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.discardBtn}
                              onPress={() => handleDiscardOp(op.op_id)}
                            >
                              <Text style={styles.discardBtnText}>Discard</Text>
                            </TouchableOpacity>
                          </View>
                        ) : null}
                      </View>
                    );
                  })
                )}
              </View>

              {/* Last 50 Sync Runs (§FE-19) */}
              {syncRuns.length > 0 ? (
                <View style={styles.card}>
                  <Text style={styles.cardHeading}>RECENT SYNC RUNS ({syncRuns.length}/50)</Text>
                  {syncRuns.slice(0, 10).map((run, idx) => (
                    <Text key={`${run.at}-${idx}`} style={styles.opItemLine}>
                      {new Date(run.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      {' · '}
                      {run.ok
                        ? `OK (↑${run.pushed} ↓${run.pulled}${run.rejected > 0 ? ` ⚠${run.rejected}` : ''})`
                        : `ERR (${run.error || 'Failed'})`}
                    </Text>
                  ))}
                </View>
              ) : null}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    height: '78%',
    maxHeight: '85%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 18,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  subtitle: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
  },
  closeBtnText: {
    fontSize: 18,
    color: theme.colors.text.secondary,
    fontWeight: '700',
  },
  centerContainer: {
    padding: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 16,
  },
  card: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cardHeading: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF2F6',
  },
  infoLabel: {
    fontSize: 13,
    color: theme.colors.text.secondary,
  },
  infoValue: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  monoValue: {
    fontSize: 11,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    color: '#334155',
    maxWidth: '65%',
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeGreen: {
    backgroundColor: '#FFEDD5',
  },
  badgeAmber: {
    backgroundColor: '#FEF3C7',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  badgeTextGreen: {
    color: '#C2410C',
  },
  badgeTextAmber: {
    color: '#B45309',
  },
  pingButton: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 12,
  },
  pingButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  emptyOutboxText: {
    fontSize: 13,
    color: '#64748B',
    fontStyle: 'italic',
    paddingVertical: 8,
  },
  opCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: 10,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  opHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  opType: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.brand.primary,
  },
  opSeq: {
    fontSize: 11,
    color: '#64748B',
  },
  opId: {
    fontSize: 11,
    color: '#475569',
    marginTop: 4,
  },
  opDetailBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginTop: 6,
    marginBottom: 4,
  },
  opDetailTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  opDetailTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
  },
  opDetailAmount: {
    fontSize: 13,
    fontWeight: '800',
    color: theme.colors.brand.primary,
    fontVariant: ['tabular-nums'],
  },
  opDetailMeta: {
    fontSize: 11,
    color: '#475569',
    marginTop: 2,
  },
  opItemsList: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 2,
  },
  opItemLine: {
    fontSize: 11,
    color: '#334155',
    lineHeight: 16,
  },
  opAttempts: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  opError: {
    fontSize: 11,
    color: '#DC2626',
    marginTop: 4,
  },
  syncMessageText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F172A',
    marginTop: 8,
    textAlign: 'center',
  },
  opHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  verifyToggleBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  verifyToggleApproved: {
    backgroundColor: '#EFE9DF',
    borderColor: '#FDBA74',
  },
  verifyToggleHeld: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
  },
  verifyToggleText: {
    fontSize: 10,
    fontWeight: '700',
  },
  verifyToggleTextApproved: {
    color: '#9A3412',
  },
  verifyToggleTextHeld: {
    color: '#92400E',
  },
  conflictCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FDE68A',
    marginBottom: 12,
  },
  conflictHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  conflictTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  conflictDismiss: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B45309',
  },
  conflictItem: {
    fontSize: 12,
    color: '#78350F',
    marginTop: 2,
  },
  opCardRejected: {
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
  },
  rejectedBadge: {
    backgroundColor: '#FEE2E2',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  rejectedBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#B91C1C',
  },
  rejectedActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  retryBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  discardBtn: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  discardBtnText: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '600',
  },
});
