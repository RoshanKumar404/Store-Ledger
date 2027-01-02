import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  Modal,
  ActivityIndicator,
  Alert,
  Platform,
  StatusBar,
} from 'react-native';
import {
  buildAttendanceSheet,
  buildChartModel,
  istDateStringFromDay,
  istDay,
  type AttendanceSheet,
  type AttendanceStatus,
} from '@kirana/shared';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { getDatabase } from '../../db';
import { AnalyticsService } from '../../services/analytics.service';
import { runSyncCycle } from '../../services/sync.service';
import { useSessionStore } from '../../store/session.store';
import { theme } from '../../theme/tokens';
import { ChartView } from './ChartView';

interface AttendanceSheetScreenProps {
  onBack?: () => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const CODE_COLORS: Record<string, string> = {
  P: theme.colors.status.positive,
  H: theme.colors.brand.amber,
  A: theme.colors.status.outOfStock,
  L: theme.colors.brand.accent,
  O: theme.colors.text.muted,
  '-': theme.colors.surface.input,
};

const MARK_OPTIONS: Array<{ status: AttendanceStatus; label: string; code: string }> = [
  { status: 'PRESENT', label: 'Present', code: 'P' },
  { status: 'HALF_DAY', label: 'Half day', code: 'H' },
  { status: 'ABSENT', label: 'Absent', code: 'A' },
  { status: 'LEAVE', label: 'Leave', code: 'L' },
  { status: 'OFF', label: 'Off', code: 'O' },
];

export function AttendanceSheetScreen({ onBack }: AttendanceSheetScreenProps) {
  const user = useSessionStore((s) => s.user);
  const isOwner = user?.role === 'OWNER';

  const now = useMemo(() => new Date(), []);
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth() + 1;
  const [year, setYear] = useState(nowYear);
  const [month, setMonth] = useState(nowMonth);
  const [minYearMonth, setMinYearMonth] = useState<{ year: number; month: number }>({
    year: nowYear,
    month: nowMonth,
  });
  const isCurrentMonth = year === nowYear && month === nowMonth;
  const canGoPrev =
    year > minYearMonth.year || (year === minYearMonth.year && month > minYearMonth.month);
  const canGoNext = year < nowYear || (year === nowYear && month < nowMonth);
  const [sheet, setSheet] = useState<AttendanceSheet | null>(null);
  const [loading, setLoading] = useState(true);
  const [showMarkModal, setShowMarkModal] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadSheet = useCallback(async () => {
    setLoading(true);
    try {
      const db = await getDatabase();
      const earliestMs = (await db.sales.getEarliestActivityAt()) ?? Date.now();
      const earliestIst = new Date(earliestMs + 19_800_000);
      setMinYearMonth({
        year: earliestIst.getUTCFullYear(),
        month: earliestIst.getUTCMonth() + 1,
      });
      const staff = isOwner
        ? await db.analytics.getStaffDirectory()
        : [{ id: user?.id || 'staff', name: user?.name || 'Me', role: user?.role || 'SALESMAN' }];
      const events = await db.analytics.getAttendanceEventsForMonth(
        year,
        month,
        isOwner ? undefined : user?.id,
      );
      setSheet(buildAttendanceSheet({ year, month, staff, events }));
    } finally {
      setLoading(false);
    }
  }, [year, month, isOwner, user?.id, user?.name, user?.role]);

  useEffect(() => {
    loadSheet();
  }, [loadSheet]);

  const handleStaffAction = async (kind: 'CHECK_IN' | 'CHECK_OUT') => {
    if (!user?.id) return;
    setSaving(true);
    try {
      const db = await getDatabase();
      const svc = new AnalyticsService(db);
      await svc.recordAttendance({
        userId: user.id,
        markedBy: user.id,
        kind,
      });
      runSyncCycle().catch(() => {});
      await loadSheet();
      Alert.alert(
        kind === 'CHECK_IN' ? 'Checked In' : 'Checked Out',
        'Recorded and queued for sync.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleOwnerMark = async (staffId: string, status: AttendanceStatus) => {
    if (!isOwner || !user?.id) return;
    setSaving(true);
    try {
      const db = await getDatabase();
      const svc = new AnalyticsService(db);
      await svc.recordAttendance({
        userId: staffId,
        markedBy: user.id,
        kind: 'MARK',
        status,
      });
      runSyncCycle().catch(() => {});
      await loadSheet();
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = async () => {
    if (!sheet) return;
    const header = [
      'Staff',
      'Role',
      ...Array.from({ length: sheet.daysInMonth }, (_, i) => String(i + 1)),
      'P',
      'A',
    ].join(',');
    const lines = sheet.rows.map((r) =>
      [
        `"${r.name.replace(/"/g, '""')}"`,
        r.role,
        ...r.days.map((d) => d.code),
        (r.presentTenths / 10).toFixed(1),
        String(r.absentCount),
      ].join(','),
    );
    const csv = [header, ...lines].join('\n');
    const dir = FileSystem.cacheDirectory;
    if (!dir) return;
    const uri = `${dir}attendance_${year}_${month}.csv`;
    await FileSystem.writeAsStringAsync(uri, csv, { encoding: FileSystem.EncodingType.UTF8 });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'Export Attendance Sheet' });
    }
  };

  const todayStr = istDateStringFromDay(istDay(Date.now()));
  const myToday = sheet?.rows[0]?.days.find((d) => d.dateStr === todayStr);

  const visibleDaysCount = useMemo(() => {
    if (!sheet) return 0;
    return isCurrentMonth ? Math.min(sheet.daysInMonth, now.getDate()) : sheet.daysInMonth;
  }, [sheet, isCurrentMonth, now]);

  const presentChartModel = useMemo(() => {
    if (!sheet || visibleDaysCount <= 0) return null;
    return buildChartModel({
      unit: 'count',
      buckets: Array.from({ length: visibleDaysCount }, (_, i) => ({
        key: String(i + 1),
        label: String(i + 1),
        fromMs: i,
        toMs: i + 1,
      })),
      series: [
        {
          id: 'present',
          label: 'Present staff',
          type: 'bar',
          values: sheet.presentPerDay.slice(0, visibleDaysCount),
        },
      ],
    });
  }, [sheet, visibleDaysCount]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        {onBack ? (
          <TouchableOpacity onPress={onBack}>
            <Text style={styles.backText}>‹ Back</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 48 }} />
        )}
        <Text style={styles.title}>Attendance</Text>
        {isOwner ? (
          <TouchableOpacity onPress={handleExportCsv}>
            <Text style={styles.exportText}>Export</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 48 }} />
        )}
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {/* Month Nav */}
        <View style={styles.monthNav}>
          <TouchableOpacity
            disabled={!canGoPrev}
            onPress={() => {
              if (!canGoPrev) return;
              if (month === 1) {
                setMonth(12);
                setYear((y) => y - 1);
              } else {
                setMonth((m) => m - 1);
              }
            }}
            style={[styles.arrowBtn, !canGoPrev && { opacity: 0.3 }]}
          >
            <Text style={styles.arrowText}>◀</Text>
          </TouchableOpacity>
          <Text style={styles.monthLabel}>
            {MONTH_NAMES[month - 1]} {year}
          </Text>
          <TouchableOpacity
            disabled={!canGoNext}
            onPress={() => {
              if (!canGoNext) return;
              if (month === 12) {
                setMonth(1);
                setYear((y) => y + 1);
              } else {
                setMonth((m) => m + 1);
              }
            }}
            style={[styles.arrowBtn, !canGoNext && { opacity: 0.3 }]}
          >
            <Text style={styles.arrowText}>▶</Text>
          </TouchableOpacity>
        </View>

        {/* Legend */}
        <View style={styles.legendRow}>
          {MARK_OPTIONS.map((m) => (
            <View key={m.code} style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: CODE_COLORS[m.code] }]} />
              <Text style={styles.legendText}>{m.label}</Text>
            </View>
          ))}
        </View>

        {/* Staff Self Check-In / Check-Out */}
        {!isOwner ? (
          <View style={styles.staffSelfCard}>
            <Text style={styles.staffSelfTitle}>Today ({todayStr})</Text>
            <Text style={styles.staffSelfSub}>
              Status: {myToday?.code === 'P' ? 'Present' : myToday?.code === 'H' ? 'Half day' : myToday?.code === 'A' ? 'Absent' : 'Not marked'}
              {myToday?.firstCheckInAt
                ? ` · In ${new Date(myToday.firstCheckInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : ''}
              {myToday?.lastCheckOutAt
                ? ` · Out ${new Date(myToday.lastCheckOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : ''}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1 }]}
                onPress={() => handleStaffAction('CHECK_IN')}
                disabled={saving}
              >
                <Text style={styles.primaryBtnText}>Check In</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => handleStaffAction('CHECK_OUT')}
                disabled={saving}
              >
                <Text style={styles.outlineBtnText}>Check Out</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {loading || !sheet ? (
          <ActivityIndicator size="large" color={theme.colors.brand.primary} style={{ marginVertical: 32 }} />
        ) : (
          <>
            {/* Scrollable Month Grid */}
            <View style={styles.gridCard}>
              <ScrollView horizontal showsHorizontalScrollIndicator={true}>
                <View>
                  <View style={styles.gridHeaderRow}>
                    <Text style={[styles.nameCol, styles.gridHeaderText]}>Staff</Text>
                    {Array.from({ length: visibleDaysCount }, (_, i) => (
                      <Text key={i + 1} style={styles.dayHeaderCell}>
                        {i + 1}
                      </Text>
                    ))}
                    <Text style={styles.sumHeaderCell}>P</Text>
                    <Text style={styles.sumHeaderCell}>A</Text>
                  </View>

                  {sheet.rows.length === 0 ? (
                    <Text style={styles.emptyStaff}>No staff members yet.</Text>
                  ) : (
                    sheet.rows.map((row) => (
                      <View key={row.userId} style={styles.gridRow}>
                        <View style={styles.nameCol}>
                          <Text style={styles.staffName} numberOfLines={1}>
                            {row.name}
                          </Text>
                          <Text style={styles.staffRole}>{row.role === 'STOREMAN' ? 'Store' : 'Sales'}</Text>
                        </View>
                        {row.days.slice(0, visibleDaysCount).map((d) => (
                          <View
                            key={d.dateStr}
                            style={[
                              styles.cellBadge,
                              { backgroundColor: CODE_COLORS[d.code] || '#E2E8F0' },
                            ]}
                          >
                            <Text
                              style={[
                                styles.cellText,
                                d.code === '-' && { color: theme.colors.text.muted },
                              ]}
                            >
                              {d.code}
                            </Text>
                          </View>
                        ))}
                        <Text style={styles.sumCell}>{(row.presentTenths / 10).toFixed(row.presentTenths % 10 === 0 ? 0 : 1)}</Text>
                        <Text style={[styles.sumCell, { color: '#DC2626' }]}>{row.absentCount}</Text>
                      </View>
                    ))
                  )}
                </View>
              </ScrollView>
            </View>
            <Text style={styles.hintText}>
              Scroll horizontally for all days. P column counts half days as 0.5.
            </Text>

            {/* Present per day chart */}
            {isOwner && presentChartModel ? (
              <View style={{ marginTop: 14 }}>
                <Text style={styles.sectionTitle}>Present per day</Text>
                <ChartView model={presentChartModel} barColor="#15803D" />
              </View>
            ) : null}

            {/* Owner Action Buttons */}
            {isOwner ? (
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
                <TouchableOpacity
                  style={[styles.primaryBtn, { flex: 1 }]}
                  onPress={() => setShowMarkModal(true)}
                >
                  <Text style={styles.primaryBtnText}>Mark today</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.outlineBtn, { flex: 1 }]}
                  onPress={handleExportCsv}
                >
                  <Text style={styles.outlineBtnText}>Export sheet</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {/* Owner Mark Today Modal */}
      <Modal visible={showMarkModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Mark Attendance ({todayStr})</Text>
              <TouchableOpacity onPress={() => setShowMarkModal(false)}>
                <Text style={styles.exportText}>Done</Text>
              </TouchableOpacity>
            </View>
            <ScrollView>
              {(sheet?.rows ?? []).map((row) => {
                const todayCell = row.days.find((d) => d.dateStr === todayStr);
                return (
                  <View key={row.userId} style={styles.markRow}>
                    <Text style={styles.staffName}>{row.name}</Text>
                    <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
                      {MARK_OPTIONS.map((opt) => {
                        const active = todayCell?.code === opt.code;
                        return (
                          <TouchableOpacity
                            key={opt.code}
                            disabled={saving}
                            onPress={() => handleOwnerMark(row.userId, opt.status)}
                            style={[
                              styles.markChip,
                              active && { backgroundColor: CODE_COLORS[opt.code], borderColor: CODE_COLORS[opt.code] },
                            ]}
                          >
                            <Text style={[styles.markChipText, active && { color: '#FFFFFF' }]}>
                              {opt.code}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surface.background,
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight ?? 24) : 0,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: theme.colors.surface.card,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border.default,
  },
  backText: { fontSize: 15, fontWeight: '700', color: theme.colors.text.primary },
  title: { fontSize: 18, fontWeight: '800', color: theme.colors.text.primary },
  exportText: { fontSize: 14, fontWeight: '700', color: theme.colors.brand.accent },
  content: { padding: 16, paddingBottom: 120 },
  monthNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  arrowBtn: { padding: 8 },
  arrowText: { fontSize: 14, color: theme.colors.text.primary },
  monthLabel: { fontSize: 16, fontWeight: '800', color: theme.colors.text.primary },
  legendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 11, color: theme.colors.text.secondary, fontWeight: '600' },
  staffSelfCard: {
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  staffSelfTitle: { fontSize: 14, fontWeight: '800', color: theme.colors.text.primary },
  staffSelfSub: { fontSize: 12, color: theme.colors.text.secondary, marginTop: 4 },
  gridCard: {
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 12,
    padding: 10,
    backgroundColor: theme.colors.surface.card,
  },
  gridHeaderRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  gridHeaderText: { fontSize: 11, fontWeight: '700', color: theme.colors.text.muted },
  nameCol: { width: 78, marginRight: 6 },
  dayHeaderCell: { width: 24, textAlign: 'center', fontSize: 10, fontWeight: '700', color: theme.colors.text.muted },
  sumHeaderCell: { width: 28, textAlign: 'center', fontSize: 11, fontWeight: '800', color: theme.colors.text.primary },
  gridRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  staffName: { fontSize: 12, fontWeight: '700', color: theme.colors.text.primary },
  staffRole: { fontSize: 10, color: theme.colors.text.muted },
  cellBadge: {
    width: 20,
    height: 20,
    marginHorizontal: 2,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellText: { fontSize: 10, fontWeight: '800', color: '#FFFFFF' },
  sumCell: { width: 28, textAlign: 'center', fontSize: 12, fontWeight: '800', color: theme.colors.text.primary },
  emptyStaff: { padding: 14, fontSize: 12, color: theme.colors.text.muted },
  hintText: { fontSize: 11, color: theme.colors.text.muted, marginTop: 6 },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: theme.colors.text.primary },
  primaryBtn: {
    backgroundColor: theme.colors.brand.primary,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FDFBF7', fontSize: 14, fontWeight: '700' },
  outlineBtn: {
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  outlineBtnText: { color: theme.colors.text.primary, fontSize: 14, fontWeight: '700' },
  modalOverlay: {
    flex: 1,
    backgroundColor: theme.colors.surface.overlay,
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: theme.colors.surface.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    maxHeight: '75%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: theme.colors.text.primary },
  markRow: {
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
  },
  markChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  markChipText: { fontSize: 12, fontWeight: '700', color: theme.colors.text.primary },
});
