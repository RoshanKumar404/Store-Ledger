import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  ActivityIndicator,
  Platform,
  StatusBar,
  BackHandler,
} from 'react-native';
import { getIstDayStart, getIstDayEnd } from '@kirana/shared';
import { getDatabase } from '../db';
import { AnalyticsService, type AlertItem } from '../services/analytics.service';
import { ReportScreen, type ReportDefinition } from '../components/analytics/ReportScreen';
import { AttendanceSheetScreen } from '../components/analytics/AttendanceSheetScreen';
import { DateRangeCalendarModal } from '../components/analytics/DateRangeCalendarModal';
import { theme } from '../theme/tokens';

type PresetId = 'today' | '7d' | 'month' | 'last_month' | 'custom';

const REPORT_CARDS = [
  { id: 'overview', badge: '₹', color: theme.colors.status.positive, title: 'Overview', sub: 'Sales, profit, expenses' },
  { id: 'customers', badge: 'C', color: theme.colors.brand.primary, title: 'Customers', sub: 'Bought, paid, udhaar' },
  { id: 'udhaar', badge: 'U', color: theme.colors.brand.amber, title: 'Udhaar', sub: 'Aging and collections' },
  { id: 'suppliers', badge: 'S', color: theme.colors.brand.accentDark, title: 'Suppliers', sub: 'Purchased, paid, rest' },
  { id: 'purchase_bills', badge: 'B', color: theme.colors.brand.primaryDark, title: 'Purchase bills', sub: 'Stock receipts and bill photos' },
  { id: 'products', badge: 'P', color: theme.colors.brand.accent, title: 'Products', sub: 'Top, slow, ABC' },
  { id: 'stock_health', badge: 'K', color: theme.colors.brand.amberDark, title: 'Stock health', sub: 'Reorder, days of cover' },
  { id: 'staff_performance', badge: 'M', color: theme.colors.brand.accent, title: 'Salesmen', sub: 'Sales per salesman' },
  { id: 'attendance', badge: 'A', color: theme.colors.brand.primaryDark, title: 'Attendance', sub: 'Monthly staff sheet' },
  { id: 'alerts', badge: '!', color: theme.colors.status.outOfStock, title: 'Alerts', sub: 'All issues' },
] as const;

function computePresetRange(preset: PresetId, minDateMs: number): { fromMs: number; toMs: number } {
  const now = Date.now();
  const todayEnd = getIstDayEnd(now);
  const minStart = getIstDayStart(minDateMs);

  if (preset === 'today') {
    return { fromMs: Math.max(minStart, getIstDayStart(now)), toMs: todayEnd };
  }
  if (preset === '7d') {
    return { fromMs: Math.max(minStart, getIstDayStart(now - 6 * 86_400_000)), toMs: todayEnd };
  }
  const d = new Date();
  if (preset === 'month') {
    const start = Date.UTC(d.getFullYear(), d.getMonth(), 1, 0, 0, 0) - 19_800_000;
    return { fromMs: Math.max(minStart, start), toMs: todayEnd };
  }
  // last_month
  const prevMonth = d.getMonth() === 0 ? 11 : d.getMonth() - 1;
  const prevYear = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
  const daysInPrev = new Date(prevYear, prevMonth + 1, 0).getDate();
  const prevStart = Date.UTC(prevYear, prevMonth, 1, 0, 0, 0) - 19_800_000;
  const prevEnd = Date.UTC(prevYear, prevMonth, daysInPrev, 23, 59, 59, 999) - 19_800_000;
  return {
    fromMs: Math.max(minStart, prevStart),
    toMs: Math.max(Math.max(minStart, prevStart), prevEnd),
  };
}

function fmtRs(paise: number): string {
  const r = Math.round(paise / 100);
  return `₹${r.toLocaleString('en-IN')}`;
}

export function AnalyticsHubScreen({ refreshToken = 0 }: { refreshToken?: number }) {
  const [preset, setPreset] = useState<PresetId>('month');
  const [minDateMs, setMinDateMs] = useState<number>(() => Date.now());
  const [customRange, setCustomRange] = useState<{ fromMs: number; toMs: number } | null>(null);
  const [showCustomModal, setShowCustomModal] = useState(false);

  const range = useMemo(() => {
    if (preset === 'custom' && customRange) {
      return customRange;
    }
    return computePresetRange(preset === 'custom' ? 'month' : preset, minDateMs);
  }, [preset, customRange, minDateMs]);

  const hasLastMonthData = useMemo(() => {
    const d = new Date();
    const curMonthStart = Date.UTC(d.getFullYear(), d.getMonth(), 1, 0, 0, 0) - 19_800_000;
    return minDateMs < curMonthStart;
  }, [minDateMs]);

  const [loading, setLoading] = useState(true);
  const [headline, setHeadline] = useState<{
    salesPaise: number;
    profitPaise: number;
    costCoverageBps: number;
    udhaarOutstandingPaise: number;
    supplierPayablePaise: number;
    alerts: AlertItem[];
    totalAlertsCount: number;
  } | null>(null);

  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [defs, setDefs] = useState<Record<string, ReportDefinition>>({});

  const loadHub = useCallback(async () => {
    setLoading(true);
    try {
      const db = await getDatabase();
      const earliest = (await db.sales.getEarliestActivityAt()) ?? Date.now();
      setMinDateMs(earliest);
      const effectiveRange =
        preset === 'custom' && customRange
          ? customRange
          : computePresetRange(preset === 'custom' ? 'month' : preset, earliest);
      const svc = new AnalyticsService(db);
      const [summary, reportDefs] = await Promise.all([
        svc.getHubSummary(effectiveRange.fromMs, effectiveRange.toMs),
        svc.buildReportDefinitions(),
      ]);
      setHeadline(summary);
      setDefs(reportDefs);
    } finally {
      setLoading(false);
    }
  }, [preset, customRange]);

  useEffect(() => {
    loadHub();
  }, [loadHub, refreshToken]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (activeReportId !== null) {
        setActiveReportId(null);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [activeReportId]);

  if (activeReportId === 'attendance') {
    return <AttendanceSheetScreen onBack={() => setActiveReportId(null)} />;
  }

  if (activeReportId && defs[activeReportId]) {
    return (
      <ReportScreen
        definition={defs[activeReportId]!}
        initialFilters={{ fromMs: range.fromMs, toMs: range.toMs, subjectId: null }}
        onBack={() => setActiveReportId(null)}
      />
    );
  }

  const covPct = headline ? Math.round(headline.costCoverageBps / 100) : 0;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <Text style={styles.title}>Analytics</Text>
          <Text style={styles.ownerBadge}>Owner only</Text>
        </View>

        <TouchableOpacity
          style={styles.rangeBar}
          onPress={() => setShowCustomModal(true)}
          activeOpacity={0.8}
        >
          <Text style={styles.rangeText}>
            {new Date(range.fromMs).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
            {' to '}
            {new Date(range.toMs).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
          </Text>
          <Text style={styles.changeLink}>Change</Text>
        </TouchableOpacity>

        {/* Preset Chips */}
        <View style={styles.presetRow}>
          {([
            { id: 'today', label: 'Today' },
            { id: '7d', label: '7 days' },
            { id: 'month', label: 'This month' },
            ...(hasLastMonthData ? [{ id: 'last_month' as const, label: 'Last month' }] : []),
            { id: 'custom', label: 'Custom' },
          ] as Array<{ id: PresetId; label: string }>).map((p) => {
            const active = preset === p.id;
            return (
              <TouchableOpacity
                key={p.id}
                style={[styles.presetChip, active && styles.presetChipActive]}
                onPress={() => {
                  if (p.id === 'custom') setShowCustomModal(true);
                  else setPreset(p.id);
                }}
              >
                <Text style={[styles.presetText, active && styles.presetTextActive]}>
                  {p.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {loading && !headline ? (
          <ActivityIndicator size="large" color={theme.colors.brand.primary} style={{ marginVertical: 32 }} />
        ) : headline ? (
          <>
            {/* 4 Headline KPIs */}
            <View style={styles.kpiGrid}>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Sales</Text>
                <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {fmtRs(headline.salesPaise)}
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel} numberOfLines={1}>
                  {covPct > 0 ? `Profit (${covPct}% cost)` : 'Profit'}
                </Text>
                <Text
                  style={[styles.kpiValue, { color: covPct > 0 ? theme.colors.status.positive : theme.colors.text.muted }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {covPct > 0 ? fmtRs(headline.profitPaise) : 'Cost missing'}
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Udhaar outstanding</Text>
                <Text
                  style={[styles.kpiValue, { color: theme.colors.brand.amber }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {fmtRs(headline.udhaarOutstandingPaise)}
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Supplier payable</Text>
                <Text
                  style={[styles.kpiValue, { color: theme.colors.status.outOfStock }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {fmtRs(headline.supplierPayablePaise)}
                </Text>
              </View>
            </View>

            {/* Needs Attention */}
            {headline.alerts.length > 0 ? (
              <View style={{ marginBottom: 14 }}>
                <Text style={styles.sectionHeading}>Needs attention</Text>
                {headline.alerts.map((a) => (
                  <TouchableOpacity
                    key={a.id}
                    onPress={() => setActiveReportId('alerts')}
                    style={[
                      styles.alertStrip,
                      a.severity === 'danger' ? styles.alertDanger : styles.alertWarning,
                    ]}
                  >
                    <Text style={styles.alertText} numberOfLines={1}>
                      {a.message}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            {/* Reports 2x4 Grid */}
            <Text style={styles.sectionHeading}>Reports</Text>
            <View style={styles.reportGrid}>
              {REPORT_CARDS.map((card) => (
                <TouchableOpacity
                  key={card.id}
                  style={styles.reportCard}
                  onPress={() => setActiveReportId(card.id)}
                  activeOpacity={0.8}
                >
                  <View style={styles.reportCardTop}>
                    <View style={[styles.reportBadge, { backgroundColor: card.color }]}>
                      <Text style={styles.reportBadgeText}>{card.badge}</Text>
                    </View>
                    {card.id === 'alerts' && headline.totalAlertsCount > 0 ? (
                      <View style={styles.countPill}>
                        <Text style={styles.countPillText}>{headline.totalAlertsCount}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.reportTitle}>{card.title}</Text>
                  <Text style={styles.reportSub} numberOfLines={1}>
                    {card.sub}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Staff Performance extra link */}
            <TouchableOpacity
              style={styles.extraRow}
              onPress={() => setActiveReportId('staff_performance')}
            >
              <Text style={styles.extraRowText}>Staff performance (sales, voids & cash)</Text>
              <Text style={styles.extraRowArrow}>›</Text>
            </TouchableOpacity>
          </>
        ) : null}
      </ScrollView>

      <DateRangeCalendarModal
        visible={showCustomModal}
        minDateMs={minDateMs}
        initialFromMs={range.fromMs}
        initialToMs={range.toMs}
        onClose={() => setShowCustomModal(false)}
        onApply={(fromMs, toMs) => {
          setCustomRange({ fromMs, toMs });
          setPreset('custom');
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight ?? 24) : 0,
  },
  content: { padding: 16, paddingBottom: 120 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  title: { fontSize: 24, fontWeight: '800', color: theme.colors.text.primary },
  ownerBadge: { fontSize: 12, fontWeight: '700', color: theme.colors.text.muted },
  rangeBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
  },
  changeLink: { fontSize: 12, fontWeight: '700', color: theme.colors.brand.accent },
  modalOverlay: {
    flex: 1,
    backgroundColor: theme.colors.surface.overlay,
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: 16,
    padding: 16,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: theme.colors.text.primary, marginBottom: 8 },
  modalLabel: { fontSize: 12, fontWeight: '600', color: theme.colors.text.secondary, marginTop: 8 },
  modalInput: {
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    backgroundColor: theme.colors.surface.input,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    marginTop: 4,
    color: theme.colors.text.primary,
  },
  modalBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  rangeText: { fontSize: 13, fontWeight: '600', color: theme.colors.text.primary },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    backgroundColor: theme.colors.surface.card,
  },
  presetChipActive: {
    backgroundColor: theme.colors.brand.accentLight,
    borderColor: theme.colors.brand.accent,
  },
  presetText: { fontSize: 12, fontWeight: '600', color: theme.colors.text.secondary },
  presetTextActive: { color: theme.colors.brand.accentDark, fontWeight: '700' },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  kpiCard: {
    width: '48.5%',
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 12,
    padding: 12,
  },
  kpiLabel: { fontSize: 11, fontWeight: '600', color: theme.colors.text.secondary },
  kpiValue: { fontSize: 20, fontWeight: '800', color: theme.colors.text.primary, marginTop: 4 },
  sectionHeading: { fontSize: 13, fontWeight: '800', color: theme.colors.text.primary, marginBottom: 8 },
  alertStrip: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 6,
  },
  alertDanger: { backgroundColor: theme.colors.status.dangerLight },
  alertWarning: { backgroundColor: theme.colors.brand.amberLight },
  alertText: { fontSize: 12, fontWeight: '700', color: theme.colors.text.primary },
  reportGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reportCard: {
    width: '48.5%',
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 14,
    padding: 12,
  },
  reportCardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  reportBadge: { width: 26, height: 26, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  reportBadgeText: { color: theme.colors.text.inverse, fontSize: 12, fontWeight: '800' },
  countPill: {
    backgroundColor: theme.colors.status.outOfStock,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  countPillText: { color: theme.colors.text.inverse, fontSize: 10, fontWeight: '800' },
  reportTitle: { fontSize: 14, fontWeight: '800', color: theme.colors.text.primary },
  reportSub: { fontSize: 11, color: theme.colors.text.muted, marginTop: 2 },
  extraRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 12,
    padding: 12,
    marginTop: 10,
  },
  extraRowText: { fontSize: 13, fontWeight: '700', color: theme.colors.text.primary },
  extraRowArrow: { fontSize: 16, fontWeight: '700', color: theme.colors.text.muted },
});
