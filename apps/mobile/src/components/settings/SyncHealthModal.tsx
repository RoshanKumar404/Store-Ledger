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
import { checkServerHealth } from '../../api/health.api';

interface SyncHealthModalProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * SyncHealthModal (§FE-11)
 *
 * Developer & Technician Diagnostic view unlocked via 5-tap gesture on version row.
 * Displays device UUID, sync cursor, outbox queue state, and connectivity ping.
 * Acceptance Rule: Zero emojis, zero SQL outside src/db.
 */
export function SyncHealthModal({ visible, onClose }: SyncHealthModalProps) {
  const [report, setReport] = useState<SyncHealthReport | null>(null);
  const [pingStatus, setPingStatus] = useState<string>('Not checked');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isPinging, setIsPinging] = useState<boolean>(false);

  const loadData = async () => {
    try {
      setIsLoading(true);
      const db = await getDatabase();
      const service = new SettingsService(db);
      const data = await service.getSyncHealthReport();
      setReport(data);
    } catch {
      // Handled silently
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (visible) {
      loadData();
    }
  }, [visible]);

  const handlePing = async () => {
    setIsPinging(true);
    try {
      const res = await checkServerHealth();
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
              <Text style={styles.title}>Sync Health Diagnostics</Text>
              <Text style={styles.subtitle}>Developer & Technician Console</Text>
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
              {/* Server & Connectivity Box */}
              <View style={styles.card}>
                <Text style={styles.cardHeading}>BACKEND CONNECTIVITY</Text>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Server URL</Text>
                  <Text style={styles.infoValue} numberOfLines={1}>
                    {report?.serverUrl || 'Default (10.0.2.2:3000)'}
                  </Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Ping Status</Text>
                  <Text style={styles.infoValue}>{pingStatus}</Text>
                </View>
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
              </View>

              {/* Outbox Items List */}
              <View style={styles.card}>
                <Text style={styles.cardHeading}>OUTBOX QUEUE ITEMS ({report?.pendingOps.length ?? 0})</Text>
                {report?.pendingOps.length === 0 ? (
                  <Text style={styles.emptyOutboxText}>
                    Outbox is completely empty. All operations synced.
                  </Text>
                ) : (
                  report?.pendingOps.map((op) => (
                    <View key={op.op_id} style={styles.opCard}>
                      <View style={styles.opHeader}>
                        <Text style={styles.opType}>{op.type}</Text>
                        <Text style={styles.opSeq}>Seq #{op.local_seq}</Text>
                      </View>
                      <Text style={styles.opId}>Op ID: {op.op_id}</Text>
                      <Text style={styles.opAttempts}>Attempts: {op.attempts} · State: {op.state}</Text>
                      {op.last_error ? (
                        <Text style={styles.opError}>Error: {op.last_error}</Text>
                      ) : null}
                    </View>
                  ))
                )}
              </View>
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
    backgroundColor: '#DCFCE7',
  },
  badgeAmber: {
    backgroundColor: '#FEF3C7',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  badgeTextGreen: {
    color: '#15803D',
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
});
