import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { theme } from '../../theme/tokens';
import { getDatabase } from '../../db';
import {
  TodayService,
  type MonthlySalesAnalytics,
  type MonthDayPoint,
} from '../../services/today.service';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

interface SalesMonthlyGraphProps {
  onRefreshTrigger?: number;
  onSelectDay?: (timestampMs: number, dp: MonthDayPoint) => void;
  onOpenDayBills?: (timestampMs: number, dp: MonthDayPoint) => void;
}

export function SalesMonthlyGraph({
  onRefreshTrigger,
  onSelectDay,
  onOpenDayBills,
}: SalesMonthlyGraphProps) {
  const currentRealDate = useMemo(() => new Date(), []);
  const currentYear = currentRealDate.getFullYear();
  const currentMonth = currentRealDate.getMonth() + 1; // 1-indexed

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(currentMonth);
  const [minYearMonth, setMinYearMonth] = useState<{ year: number; month: number }>({
    year: currentYear,
    month: currentMonth,
  });
  const [analytics, setAnalytics] = useState<MonthlySalesAnalytics | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedDay, setSelectedDay] = useState<MonthDayPoint | null>(null);
  const [showMonthPicker, setShowMonthPicker] = useState<boolean>(false);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const db = await getDatabase();
      const earliestMs = (await db.sales.getEarliestActivityAt()) ?? Date.now();
      const earliestIst = new Date(earliestMs + 19_800_000);
      setMinYearMonth({
        year: earliestIst.getUTCFullYear(),
        month: earliestIst.getUTCMonth() + 1,
      });
      const service = new TodayService(db);
      const data = await service.getMonthlySalesAnalytics(selectedYear, selectedMonth);
      setAnalytics(data);

      // Default selected day: current day of this month, or highest day
      if (selectedYear === currentYear && selectedMonth === currentMonth) {
        const todayPoint = data.days.find((d) => d.day === currentRealDate.getDate());
        setSelectedDay(todayPoint || data.days[data.days.length - 1] || null);
      } else {
        const peakPoint = data.days.find((d) => d.day === data.highestDayNumber);
        setSelectedDay(peakPoint || data.days[0] || null);
      }
    } catch {
      // Handled silently
    } finally {
      setLoading(false);
    }
  }, [selectedYear, selectedMonth, currentYear, currentMonth, currentRealDate]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics, onRefreshTrigger]);

  const canGoPrev =
    selectedYear > minYearMonth.year ||
    (selectedYear === minYearMonth.year && selectedMonth > minYearMonth.month);

  const handlePrevMonth = () => {
    if (!canGoPrev) return;
    if (selectedMonth === 1) {
      setSelectedMonth(12);
      setSelectedYear((y) => y - 1);
    } else {
      setSelectedMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    // Cannot go beyond current month of current year
    if (selectedYear === currentYear && selectedMonth >= currentMonth) return;

    if (selectedMonth === 12) {
      setSelectedMonth(1);
      setSelectedYear((y) => y + 1);
    } else {
      setSelectedMonth((m) => m + 1);
    }
  };

  const canGoNext = !(selectedYear === currentYear && selectedMonth >= currentMonth);

  const isThisMonth = selectedYear === currentYear && selectedMonth === currentMonth;

  return (
    <View style={styles.container}>
      {/* Header & Month Navigator */}
      <View style={styles.headerRow}>
        <View style={styles.titleCol}>
          <Text style={styles.title}>SALES REVENUE GRAPH</Text>
          <Text style={styles.subtitle}>Daily Sales Chart & Analysis</Text>
        </View>

        <View style={styles.navControls}>
          <TouchableOpacity
            style={[styles.navArrowBtn, !canGoPrev && styles.navArrowBtnDisabled]}
            onPress={handlePrevMonth}
            disabled={!canGoPrev}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.navArrowText, !canGoPrev && styles.navArrowTextDisabled]}>‹</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.monthBadge}
            onPress={() => setShowMonthPicker(!showMonthPicker)}
            activeOpacity={0.8}
          >
            <Text style={styles.monthBadgeText}>
              {analytics?.monthName || 'Loading...'}
              {isThisMonth ? ' (Current)' : ''}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.navArrowBtn, !canGoNext && styles.navArrowBtnDisabled]}
            onPress={handleNextMonth}
            disabled={!canGoNext}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.navArrowText, !canGoNext && styles.navArrowTextDisabled]}>›</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Month Picker Dropdown Drawer */}
      {showMonthPicker ? (
        <View style={styles.monthPickerDrawer}>
          <Text style={styles.monthPickerTitle}>Choose Month ({selectedYear})</Text>
          <View style={styles.monthChipsRow}>
            {MONTH_NAMES.map((name, idx) => {
              const mNum = idx + 1;
              const isFuture = selectedYear === currentYear && mNum > currentMonth;
              const isBeforeJoin =
                selectedYear < minYearMonth.year ||
                (selectedYear === minYearMonth.year && mNum < minYearMonth.month);
              const isDisabled = isFuture || isBeforeJoin;
              const isSelected = selectedMonth === mNum;

              return (
                <TouchableOpacity
                  key={name}
                  style={[
                    styles.monthChip,
                    isSelected && styles.monthChipActive,
                    isDisabled && styles.monthChipDisabled,
                  ]}
                  disabled={isDisabled}
                  onPress={() => {
                    setSelectedMonth(mNum);
                    setShowMonthPicker(false);
                  }}
                >
                  <Text
                    style={[
                      styles.monthChipText,
                      isSelected && styles.monthChipTextActive,
                      isDisabled && styles.monthChipTextDisabled,
                    ]}
                  >
                    {name.substring(0, 3)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="small" color={theme.colors.brand.primary} />
          <Text style={styles.loadingText}>Calculating monthly sales analytics...</Text>
        </View>
      ) : (
        <>
          {/* Key Monthly Summary Metrics */}
          <View style={styles.kpiRow}>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>TOTAL SALES</Text>
              <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65}>
                ₹{analytics ? analytics.totalSalesRupees.toFixed(2) : '0.00'}
              </Text>
              <Text style={styles.kpiSub}>{analytics?.totalBills ?? 0} Bills Total</Text>
            </View>

            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>DAILY AVERAGE</Text>
              <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65}>
                ₹{analytics ? analytics.dailyAverageRupees.toFixed(0) : '0'}
              </Text>
              <Text style={styles.kpiSub}>Per Day Revenue</Text>
            </View>

            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>PEAK DAY</Text>
              <Text style={[styles.kpiValue, { color: '#C2410C' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65}>
                ₹{analytics ? analytics.highestDayRupees.toFixed(0) : '0'}
              </Text>
              <Text style={styles.kpiSub}>Day {analytics?.highestDayNumber ?? 1}</Text>
            </View>
          </View>

          {/* Active Day Inspection Banner */}
          {selectedDay ? (
            <TouchableOpacity
              style={styles.inspectionBanner}
              activeOpacity={onOpenDayBills ? 0.75 : 1}
              onPress={() => {
                if (!onOpenDayBills) return;
                const dayMs = Date.UTC(selectedYear, selectedMonth - 1, selectedDay.day, 6, 30, 0);
                onOpenDayBills(dayMs, selectedDay);
              }}
            >
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.inspectionDayText} numberOfLines={1}>
                  {selectedDay.dateStr} (Day {selectedDay.day})
                </Text>
                <Text style={styles.inspectionBillsText} numberOfLines={1}>
                  {selectedDay.billsCount} {selectedDay.billsCount === 1 ? 'sale completed' : 'sales completed'}
                  {onOpenDayBills ? ' · Tap for bills ›' : ''}
                </Text>
              </View>
              <Text
                style={styles.inspectionAmountText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                ₹{selectedDay.totalRupees.toFixed(2)}
              </Text>
            </TouchableOpacity>
          ) : null}

          {/* Sine-Wave Curve Chart Container */}
          <View style={styles.chartContainer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chartScrollContent}
            >
              {(() => {
                const days = analytics?.days ?? [];
                if (days.length === 0) return null;

                const COL_W = 28;
                const CHART_H = 128;
                const TOP_PAD = 18;
                const BOT_PAD = 10;
                const PLOT_H = CHART_H - TOP_PAD - BOT_PAD;
                const totalW = days.length * COL_W;
                const scaleMax = analytics && analytics.highestDayRupees > 0 ? analytics.highestDayRupees : 100;

                const points = days.map((dp, idx) => {
                  const ratio = Math.min(Math.max(dp.totalRupees / scaleMax, 0), 1);
                  const x = idx * COL_W + COL_W / 2;
                  const y = TOP_PAD + PLOT_H * (1 - ratio);
                  return { x, y, dp };
                });

                // Build cosine-interpolated sine-wave curve segments between consecutive days
                const SUB_STEPS = 6;
                const curvePoints: Array<{ x: number; y: number }> = [];
                for (let i = 0; i < points.length - 1; i++) {
                  const p0 = points[i]!;
                  const p1 = points[i + 1]!;
                  for (let s = 0; s < SUB_STEPS; s++) {
                    const mu = s / SUB_STEPS;
                    const mu2 = (1 - Math.cos(mu * Math.PI)) / 2;
                    curvePoints.push({
                      x: p0.x + (p1.x - p0.x) * mu,
                      y: p0.y * (1 - mu2) + p1.y * mu2,
                    });
                  }
                }
                const lastPt = points[points.length - 1]!;
                curvePoints.push({ x: lastPt.x, y: lastPt.y });

                return (
                  <View style={{ width: totalW, height: CHART_H + 24 }}>
                    {/* Plot Canvas */}
                    <View style={{ width: totalW, height: CHART_H, position: 'relative' }}>
                      {/* Horizontal guide lines */}
                      <View style={[styles.guideLine, { top: TOP_PAD }]} />
                      <View style={[styles.guideLine, { top: TOP_PAD + PLOT_H / 2 }]} />
                      <View style={[styles.guideLine, { top: TOP_PAD + PLOT_H }]} />

                      {/* Soft area fill under the sine wave */}
                      {curvePoints.map((cp, idx) => {
                        const fillH = Math.max(TOP_PAD + PLOT_H - cp.y, 0);
                        if (fillH <= 0) return null;
                        return (
                          <View
                            key={`area-${idx}`}
                            style={{
                              position: 'absolute',
                              left: cp.x - 2.5,
                              top: cp.y,
                              width: 5,
                              height: fillH,
                              backgroundColor: 'rgba(194, 65, 12, 0.12)',
                            }}
                          />
                        );
                      })}

                      {/* Smooth sine-wave line segments */}
                      {curvePoints.slice(0, -1).map((pA, idx) => {
                        const pB = curvePoints[idx + 1]!;
                        const dx = pB.x - pA.x;
                        const dy = pB.y - pA.y;
                        const len = Math.sqrt(dx * dx + dy * dy);
                        const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
                        const midX = (pA.x + pB.x) / 2;
                        const midY = (pA.y + pB.y) / 2;
                        return (
                          <View
                            key={`seg-${idx}`}
                            style={{
                              position: 'absolute',
                              left: midX - len / 2,
                              top: midY - 1.5,
                              width: len + 1,
                              height: 3,
                              borderRadius: 1.5,
                              backgroundColor: theme.colors.brand.primary,
                              transform: [{ rotate: `${angleDeg}deg` }],
                            }}
                          />
                        );
                      })}

                      {/* Interactive day nodes */}
                      {points.map(({ x, y, dp }) => {
                        const isSelected = selectedDay?.day === dp.day;
                        const isPeak = analytics && dp.day === analytics.highestDayNumber && dp.totalRupees > 0;
                        const hasSales = dp.totalRupees > 0;
                        const dotSize = isSelected ? 11 : hasSales ? 7 : 5;

                        return (
                          <TouchableOpacity
                            key={`pt-${dp.day}`}
                            onPress={() => {
                              setSelectedDay(dp);
                              if (onSelectDay) {
                                const dayMs = Date.UTC(selectedYear, selectedMonth - 1, dp.day, 6, 30, 0);
                                onSelectDay(dayMs, dp);
                              }
                            }}
                            activeOpacity={0.75}
                            style={{
                              position: 'absolute',
                              left: x - 14,
                              top: 0,
                              width: 28,
                              height: CHART_H,
                              alignItems: 'center',
                            }}
                          >
                            {isSelected && hasSales ? (
                              <Text
                                style={{
                                  position: 'absolute',
                                  top: Math.max(y - 16, 0),
                                  fontSize: 9,
                                  fontWeight: '700',
                                  color: theme.colors.brand.primaryDark,
                                }}
                                numberOfLines={1}
                              >
                                ₹{dp.totalRupees.toFixed(0)}
                              </Text>
                            ) : null}
                            <View
                              style={{
                                position: 'absolute',
                                top: y - dotSize / 2,
                                width: dotSize,
                                height: dotSize,
                                borderRadius: dotSize / 2,
                                backgroundColor: isSelected
                                  ? '#C2410C'
                                  : isPeak
                                    ? '#EA580C'
                                    : hasSales
                                      ? theme.colors.brand.primary
                                      : '#CBD5E1',
                                borderWidth: isSelected ? 2 : 1,
                                borderColor: '#FFFFFF',
                              }}
                            />
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {/* Day X-axis labels */}
                    <View style={{ flexDirection: 'row', marginTop: 4 }}>
                      {days.map((dp) => {
                        const isSelected = selectedDay?.day === dp.day;
                        const isPeak = analytics && dp.day === analytics.highestDayNumber && dp.totalRupees > 0;
                        return (
                          <TouchableOpacity
                            key={`lbl-${dp.day}`}
                            style={{ width: COL_W, alignItems: 'center' }}
                            onPress={() => setSelectedDay(dp)}
                          >
                            <Text
                              style={[
                                styles.barDayLabel,
                                isSelected && styles.barDayLabelSelected,
                                isPeak && styles.barDayLabelPeak,
                              ]}
                            >
                              {dp.day}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                );
              })()}
            </ScrollView>
          </View>
          <Text style={styles.chartFooterNote}>
            Tap any day bar to inspect total sales revenue & bill count
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginHorizontal: 16,
    marginTop: 16,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  titleCol: {
    flex: 1,
    minWidth: 140,
  },
  title: {
    fontSize: 12,
    fontWeight: '800',
    color: '#334155',
    letterSpacing: 0.6,
  },
  subtitle: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  navControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  navArrowBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navArrowBtnDisabled: {
    opacity: 0.35,
  },
  navArrowText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1E293B',
    lineHeight: 18,
  },
  navArrowTextDisabled: {
    color: '#94A3B8',
  },
  monthBadge: {
    backgroundColor: '#EFE9DF',
    borderWidth: 1,
    borderColor: '#FDBA74',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  monthBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#9A3412',
  },
  monthPickerDrawer: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  monthPickerTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 8,
  },
  monthChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  monthChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  monthChipActive: {
    backgroundColor: theme.colors.brand.primary,
    borderColor: theme.colors.brand.primary,
  },
  monthChipDisabled: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
    opacity: 0.5,
  },
  monthChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#334155',
  },
  monthChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  monthChipTextDisabled: {
    color: '#94A3B8',
  },
  loadingBox: {
    paddingVertical: 36,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 12,
    color: '#64748B',
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  kpiCard: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#F1F5F9',
  },
  kpiLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.4,
  },
  kpiValue: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 3,
  },
  kpiSub: {
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 2,
  },
  inspectionBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFEDD5',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
  },
  inspectionDayText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#9A3412',
  },
  inspectionBillsText: {
    fontSize: 11,
    color: '#EA580C',
  },
  inspectionAmountText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#9A3412',
    flexShrink: 0,
    maxWidth: '48%',
    textAlign: 'right',
  },
  chartContainer: {
    height: 168,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  guideLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: '#E2E8F0',
  },
  chartScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  barColumn: {
    alignItems: 'center',
    width: 20,
    justifyContent: 'flex-end',
  },
  barTrack: {
    height: 125,
    width: 14,
    backgroundColor: '#E2E8F0',
    borderRadius: 4,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: {
    width: '100%',
    backgroundColor: theme.colors.brand.primary,
    borderRadius: 4,
  },
  barFillZero: {
    backgroundColor: '#CBD5E1',
  },
  barFillSelected: {
    backgroundColor: '#C2410C',
  },
  barFillPeak: {
    backgroundColor: '#C2410C',
  },
  barDayLabel: {
    fontSize: 9,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 4,
  },
  barDayLabelSelected: {
    color: '#C2410C',
    fontWeight: '800',
  },
  barDayLabelPeak: {
    color: '#C2410C',
    fontWeight: '800',
  },
  chartFooterNote: {
    fontSize: 10,
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 6,
  },
});
