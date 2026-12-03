import { useState, useRef } from 'react';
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
import * as Sharing from 'expo-sharing';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import { exportDatasetCsv, type ExportDataset } from '../../services/bill-export.service';
import { runSyncCycle } from '../../services/sync.service';

interface ExportModalProps {
  visible: boolean;
  onClose: () => void;
}

const DATASETS: Array<{ id: ExportDataset; label: string; desc: string }> = [
  { id: 'BILLS', label: 'Bills Summary', desc: 'All bills with bill no, customer, mode & total' },
  { id: 'BILL_ITEMS', label: 'Bill Line Items', desc: 'Itemized quantities, rates & totals per bill' },
  { id: 'UDHAAR', label: 'Customer Udhaar', desc: 'Customer codes, phones & outstanding balances' },
  { id: 'STOCK', label: 'Product Stock', desc: 'Current inventory quantities & prices' },
  { id: 'EXPENSES', label: 'Store Expenses', desc: 'Recorded shop expenses by category' },
  { id: 'PURCHASES', label: 'Stock Purchases', desc: 'Supplier purchase invoices & totals' },
];

type DateRangeKey = 'ALL' | 'THIS_MONTH' | 'LAST_30' | 'TODAY';

export function ExportModal({ visible, onClose }: ExportModalProps) {
  const [dataset, setDataset] = useState<ExportDataset>('BILLS');
  const [range, setRange] = useState<DateRangeKey>('THIS_MONTH');
  const [isExporting, setIsExporting] = useState(false);
  const [progressRows, setProgressRows] = useState(0);
  const cancelledRef = useRef(false);

  const resolveRangeMs = (): { fromMs: number | null; toMs: number | null } => {
    const now = Date.now();
    if (range === 'ALL') return { fromMs: null, toMs: null };
    if (range === 'TODAY') {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      return { fromMs: d.getTime(), toMs: now };
    }
    if (range === 'LAST_30') {
      return { fromMs: now - 30 * 86_400_000, toMs: now };
    }
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return { fromMs: d.getTime(), toMs: now };
  };

  const handleExport = async () => {
    cancelledRef.current = false;
    setIsExporting(true);
    setProgressRows(0);
    try {
      const db = await getDatabase();
      const { fromMs, toMs } = resolveRangeMs();
      const res = await exportDatasetCsv(db, {
        dataset,
        fromMs,
        toMs,
        onProgress: setProgressRows,
        shouldCancel: () => cancelledRef.current,
      });
      if (res.cancelled) {
        Alert.alert('Cancelled', 'CSV export was cancelled.');
        return;
      }
      runSyncCycle().catch(() => {});
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(res.uri, {
          mimeType: 'text/csv',
          dialogTitle: `Export ${dataset} (${res.rowCount} rows)`,
          UTI: 'public.comma-separated-values-text',
        });
      } else {
        Alert.alert('Export Ready', `Exported ${res.rowCount} rows to cache.`);
      }
    } catch (err: any) {
      Alert.alert('Export Failed', err?.message || 'Unable to generate CSV.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>Export Data (CSV)</Text>
            <TouchableOpacity onPress={onClose}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body}>
            <View style={styles.warningBox}>
              <Text style={styles.warningTitle}>Owner-Only Privacy Notice</Text>
              <Text style={styles.warningSub}>
                Exported CSV files contain business and customer records. Share only with trusted apps. Export activity is logged in the shop audit log.
              </Text>
            </View>

            <Text style={styles.sectionLabel}>CHOOSE DATASET</Text>
            {DATASETS.map((ds) => (
              <TouchableOpacity
                key={ds.id}
                style={[styles.dsCard, dataset === ds.id && styles.dsCardActive]}
                onPress={() => setDataset(ds.id)}
              >
                <Text style={[styles.dsTitle, dataset === ds.id && styles.dsTitleActive]}>{ds.label}</Text>
                <Text style={styles.dsDesc}>{ds.desc}</Text>
              </TouchableOpacity>
            ))}

            <Text style={styles.sectionLabel}>DATE RANGE</Text>
            <View style={styles.rangeRow}>
              {(
                [
                  { id: 'TODAY', label: 'Today' },
                  { id: 'THIS_MONTH', label: 'This Month' },
                  { id: 'LAST_30', label: 'Last 30d' },
                  { id: 'ALL', label: 'All Time' },
                ] as const
              ).map((r) => (
                <TouchableOpacity
                  key={r.id}
                  style={[styles.rangeChip, range === r.id && styles.rangeChipActive]}
                  onPress={() => setRange(r.id)}
                >
                  <Text style={[styles.rangeText, range === r.id && styles.rangeTextActive]}>{r.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {isExporting ? (
              <View style={styles.progressBox}>
                <ActivityIndicator size="small" color={theme.colors.brand.primary} />
                <Text style={styles.progressText}>Writing CSV... {progressRows} rows</Text>
                <TouchableOpacity onPress={() => { cancelledRef.current = true; }}>
                  <Text style={styles.cancelText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity style={styles.exportBtn} onPress={handleExport}>
                <Text style={styles.exportBtnText}>Generate & Share CSV</Text>
              </TouchableOpacity>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.6)', justifyContent: 'center', padding: 14 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, height: '86%', overflow: 'hidden' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  title: { fontSize: 17, fontWeight: '700', color: '#0F172A' },
  closeText: { fontSize: 18, fontWeight: '700', color: '#64748B', padding: 4 },
  body: { padding: 16, gap: 10 },
  warningBox: { backgroundColor: '#FEF3C7', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#FDE68A' },
  warningTitle: { fontSize: 12, fontWeight: '700', color: '#92400E', marginBottom: 3 },
  warningSub: { fontSize: 11, color: '#92400E', lineHeight: 16 },
  sectionLabel: { fontSize: 11, fontWeight: '700', color: '#64748B', letterSpacing: 0.6, marginTop: 6 },
  dsCard: { padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' },
  dsCardActive: { backgroundColor: '#EFE9DF', borderColor: theme.colors.brand.primary },
  dsTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  dsTitleActive: { color: theme.colors.brand.primaryDark },
  dsDesc: { fontSize: 11, color: '#64748B', marginTop: 2 },
  rangeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  rangeChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC' },
  rangeChipActive: { backgroundColor: theme.colors.brand.primary, borderColor: theme.colors.brand.primary },
  rangeText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  rangeTextActive: { color: '#FFFFFF', fontWeight: '700' },
  progressBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 14 },
  progressText: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  cancelText: { fontSize: 13, fontWeight: '700', color: '#DC2626' },
  exportBtn: { backgroundColor: theme.colors.brand.primary, borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 10 },
  exportBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
