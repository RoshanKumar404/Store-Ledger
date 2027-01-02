import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  ActivityIndicator,
} from 'react-native';
import { getIstDayStart, getIstDayEnd } from '@kirana/shared';
import { getDatabase } from '../db';
import { AnalyticsService, type AlertItem } from '../services/analytics.service';
import { ReportScreen, type ReportDefinition } from '../components/analytics/ReportScreen';
import { AttendanceSheetScreen } from '../components/analytics/AttendanceSheetScreen';
import { theme } from '../theme/tokens';

type PresetId = 'today' | '7d' | 'month' | 'last_month';

const REPORT_CARDS = [
  { id: 'overview', badge: '₹', color: '#15803D', title: 'Overview', sub: 'Sales, profit, expenses' },
  { id: 'customers', badge: 'C', color: '#2563EB', title: 'Customers', sub: 'Bought, paid, udhaar' },
  { id: 'udhaar', badge: 'U', color: '#D97706', title: 'Udhaar', sub: 'Aging and collections' },
  { id: 'suppliers', badge: 'S', color: '#9333EA', title: 'Suppliers', sub: 'Purchased, paid, rest' },
  { id: 'products', badge: 'P', color: '#DC2626', title: 'Products', sub: 'Top, slow, ABC' },
  { id: 'stock_health', badge: 'K', color: '#0D9488', title: 'Stock health', sub: 'Reorder, days of cover' },
  { id: 'attendance', badge: 'A', color: '#1E293B', title: 'Attendance', sub: 'Monthly staff sheet' },
  { id: 'alerts', badge: '!', color: '#B91C1C', title: 'Alerts', sub: 'All issues' },
] as const;

function computePresetRange(preset: PresetId): { fromMs: number; toMs: number } {
  const now = Date.now();
  const todayEnd = getIstDayEnd(now);
  if (preset === 'today') {
    return { fromMs: getIstDayStart(now), toMs: todayEnd };
  }
  if (preset === '7d') {
    return { fromMs: getIstDayStart(now - 6 * 86_400_000), toMs: todayEnd };
  }
  const d = new Date();
  if (preset === 'month') {
    const start = Date.UTC(d.getFullYear(), d.getMonth(), 1, 0, 0, 0) - 19_800_000;
    return { fromMs: start, toMs: todayEnd };
  }
  // last_month
  const prevMonth = d.getMonth() === 0 ? 11 : d.getMonth() - 1;
  const prevYear = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
  const daysInPrev = new Date(prevYear, prevMonth + 1, 0).getDate();
  return {
    fromMs: Date.UTC(prevYear, prevMonth, 1, 0, 0, 0) - 19_800_000,
    toMs: Date.UTC(prevYear, prevMonth, daysInPrev, 23, 59, 59, 999) - 19_800_000,
  };
}

function fmtRs(paise: number): string {
  const r = Math.round(paise / 100);
  return `₹${r.toLocaleString('en-IN')}`;
}

export function AnalyticsHubScreen() {
  const [preset, setPreset] = useState<PresetId>('month');
  const range = useMemo(() => computePresetRange(preset), [preset]);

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
      const svc = new AnalyticsService(db);
      const [summary, reportDefs] = await Promise.all([
        svc.getHubSummary(range.fromMs, range.toMs),
        svc.buildReportDefinitions(),
      ]);
      setHeadline(summary);
      setDefs(reportDefs);
    } finally {
      setLoading(false);
    }
  }, [range.fromMs, range.toMs]);

  useEffect(() => {
    loadHub();
  }, [loadHub]);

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

        <View style={styles.rangeBar}>
          <Text style={styles.rangeText}>
            {new Date(range.fromMs).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
            {' to '}
            {new Date(range.toMs).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
          </Text>
        </View>

        {/* Preset Chips */}
        <View style={styles.presetRow}>
          {(
            [
              { id: 'today', label: 'Today' },
              { id: '7d', label: '7 days' },
              { id: 'month', label: 'This month' },
              { id: 'last_month', label: 'Last month' },
            ] as const
          ).map((p) => {
            const active = preset === p.id;
            return (
              <TouchableOpacity
                key={p.id}
                style={[styles.presetChip, active && styles.presetChipActive]}
                onPress={() => setPreset(p.id)}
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
                  Profit ({covPct}% cost)
                </Text>
                <Text
                  style={[styles.kpiValue, { color: '#15803D' }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {fmtRs(headline.profitPaise)}
                </Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiLabel}>Udhaar outstanding</Text>
                <Text
                  style={[styles.kpiValue, { color: '#D97706' }]}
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
                  style={[styles.kpiValue, { color: '#DC2626' }]}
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { padding: 16, paddingBottom: 40 },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  title: { fontSize: 24, fontWeight: '800', color: theme.colors.text.primary },
  ownerBadge: { fontSize: 12, fontWeight: '700', color: theme.colors.text.muted },
  rangeBar: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
  },
  rangeText: { fontSize: 13, fontWeight: '600', color: theme.colors.text.primary },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  presetChipActive: {
    backgroundColor: '#FEF3C7',
    borderColor: '#D97706',
  },
  presetText: { fontSize: 12, fontWeight: '600', color: theme.colors.text.secondary },
  presetTextActive: { color: '#92400E', fontWeight: '700' },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  kpiCard: {
    width: '48.5%',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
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
  alertDanger: { backgroundColor: '#FEE2E2' },
  alertWarning: { backgroundColor: '#FEF3C7' },
  alertText: { fontSize: 12, fontWeight: '700', color: theme.colors.text.primary },
  reportGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reportCard: {
    width: '48.5%',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
  },
  reportCardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  reportBadge: { width: 26, height: 26, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  reportBadgeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  countPill: {
    backgroundColor: '#B91C1C',
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  countPillText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  reportTitle: { fontSize: 14, fontWeight: '800', color: theme.colors.text.primary },
  reportSub: { fontSize: 11, color: theme.colors.text.muted, marginTop: 2 },
  extraRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginTop: 10,
  },
  extraRowText: { fontSize: 13, fontWeight: '700', color: theme.colors.text.primary },
  extraRowArrow: { fontSize: 16, fontWeight: '700', color: theme.colors.text.muted },
});
