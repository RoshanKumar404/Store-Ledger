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
}

export function SalesMonthlyGraph({ onRefreshTrigger }: SalesMonthlyGraphProps) {
  const currentRealDate = useMemo(() => new Date(), []);
  const currentYear = currentRealDate.getFullYear();
  const currentMonth = currentRealDate.getMonth() + 1; // 1-indexed

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(currentMonth);
  const [analytics, setAnalytics] = useState<MonthlySalesAnalytics | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedDay, setSelectedDay] = useState<MonthDayPoint | null>(null);
  const [showMonthPicker, setShowMonthPicker] = useState<boolean>(false);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const db = await getDatabase();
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

  const handlePrevMonth = () => {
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

  const maxDailyRupees = analytics ? Math.max(analytics.highestDayRupees, 100) : 100;
  const isThisMonth = selectedYear === currentYear && selectedMonth === currentMonth;

  return (
    <View style={styles.container}>
      {/* Header & Month Navigator */}
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>SALES REVENUE GRAPH</Text>
          <Text style={styles.subtitle}>दैनिक बिक्री चार्ट एवं विश्लेषण</Text>
        </View>

        <View style={styles.navControls}>
          <TouchableOpacity
            style={styles.navArrowBtn}
            onPress={handlePrevMonth}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={styles.navArrowText}>‹</Text>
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
              const isSelected = selectedMonth === mNum;

              return (
                <TouchableOpacity
                  key={name}
                  style={[
                    styles.monthChip,
                    isSelected && styles.monthChipActive,
                    isFuture && styles.monthChipDisabled,
                  ]}
                  disabled={isFuture}
                  onPress={() => {
                    setSelectedMonth(mNum);
                    setShowMonthPicker(false);
                  }}
                >
                  <Text
                    style={[
                      styles.monthChipText,
                      isSelected && styles.monthChipTextActive,
                      isFuture && styles.monthChipTextDisabled,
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
              <Text style={styles.kpiValue}>
                ₹{analytics ? analytics.totalSalesRupees.toFixed(2) : '0.00'}
              </Text>
              <Text style={styles.kpiSub}>{analytics?.totalBills ?? 0} Bills Total</Text>
            </View>

            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>DAILY AVERAGE</Text>
              <Text style={styles.kpiValue}>
                ₹{analytics ? analytics.dailyAverageRupees.toFixed(0) : '0'}
              </Text>
              <Text style={styles.kpiSub}>Per Day Revenue</Text>
            </View>

            <View style={styles.kpiCard}>
              <Text style={styles.kpiLabel}>PEAK DAY</Text>
              <Text style={[styles.kpiValue, { color: '#0284C7' }]}>
                ₹{analytics ? analytics.highestDayRupees.toFixed(0) : '0'}
              </Text>
              <Text style={styles.kpiSub}>Day {analytics?.highestDayNumber ?? 1}</Text>
            </View>
          </View>

          {/* Active Day Inspection Banner */}
          {selectedDay ? (
            <View style={styles.inspectionBanner}>
              <View>
                <Text style={styles.inspectionDayText}>{selectedDay.dateStr} (Day {selectedDay.day})</Text>
                <Text style={styles.inspectionBillsText}>
                  {selectedDay.billsCount} {selectedDay.billsCount === 1 ? 'sale completed' : 'sales completed'}
                </Text>
              </View>
              <Text style={styles.inspectionAmountText}>
                ₹{selectedDay.totalRupees.toFixed(2)}
              </Text>
            </View>
          ) : null}

          {/* Bar Chart Container */}
          <View style={styles.chartContainer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chartScrollContent}
            >
              {analytics?.days.map((dp) => {
                const isSelected = selectedDay?.day === dp.day;
                const ratio = Math.min(dp.totalRupees / maxDailyRupees, 1);
                // Minimum bar height 4px for zero, max 130px
                const barHeight = dp.totalRupees > 0 ? Math.max(Math.round(ratio * 120), 10) : 4;
                const isPeak = dp.day === analytics.highestDayNumber && dp.totalRupees > 0;

                return (
                  <TouchableOpacity
                    key={dp.day}
                    style={styles.barColumn}
                    onPress={() => setSelectedDay(dp)}
                    activeOpacity={0.7}
                  >
                    <View style={styles.barTrack}>
                      <View
                        style={[
                          styles.barFill,
                          { height: barHeight },
                          dp.totalRupees === 0 && styles.barFillZero,
                          isSelected && styles.barFillSelected,
                          isPeak && !isSelected && styles.barFillPeak,
                        ]}
                      />
                    </View>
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
    marginBottom: 12,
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
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  monthBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065F46',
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
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
  },
  inspectionDayText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  inspectionBillsText: {
    fontSize: 11,
    color: '#3B82F6',
  },
  inspectionAmountText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1D4ED8',
  },
  chartContainer: {
    height: 160,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  chartScrollContent: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 6,
    gap: 6,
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
    backgroundColor: '#2563EB',
  },
  barFillPeak: {
    backgroundColor: '#059669',
  },
  barDayLabel: {
    fontSize: 9,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 4,
  },
  barDayLabelSelected: {
    color: '#2563EB',
    fontWeight: '800',
  },
  barDayLabelPeak: {
    color: '#059669',
    fontWeight: '800',
  },
  chartFooterNote: {
    fontSize: 10,
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 6,
  },
});
