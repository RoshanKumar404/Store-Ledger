import React, { useMemo, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import type { ChartModel, ChartUnit } from '@kirana/shared';
import { theme } from '../../theme/tokens';

interface ChartViewProps {
  model: ChartModel;
  selectedBucketKey?: string | null;
  onSelectBucket?: (key: string | null) => void;
  summaryText?: string;
  activeSeriesIds?: string[];
  onToggleSeries?: (seriesId: string) => void;
  barColor?: string;
  lineColor?: string;
}

function formatChartValue(val: number, unit: ChartUnit): string {
  if (unit === 'paise') {
    const r = val / 100;
    return `₹${r % 1 === 0 ? r.toFixed(0) : r.toFixed(2)}`;
  }
  if (unit === 'qty') {
    return Number((val / 1000).toFixed(3)).toString();
  }
  return String(val);
}

function formatAxisLabel(val: number, unit: ChartUnit): string {
  if (unit === 'paise') {
    const r = val / 100;
    if (r >= 100000) return `${(r / 100000).toFixed(1)}L`;
    if (r >= 1000) return `${Math.round(r / 1000)}k`;
    return String(Math.round(r));
  }
  if (val >= 1000) return `${(val / 1000).toFixed(1)}k`;
  return String(val);
}

export const ChartView = React.memo(function ChartView({
  model,
  selectedBucketKey,
  onSelectBucket,
  summaryText,
  activeSeriesIds,
  barColor = '#4F77E5',
  lineColor = '#15803D',
}: ChartViewProps) {
  const [tooltipIndex, setTooltipIndex] = useState<number | null>(null);

  const visibleSeries = useMemo(() => {
    if (!activeSeriesIds || activeSeriesIds.length === 0) return model.series;
    return model.series.filter((s) => activeSeriesIds.includes(s.id));
  }, [model.series, activeSeriesIds]);

  const barSeries = visibleSeries.find((s) => s.type === 'bar');
  const lineSeriesList = visibleSeries.filter((s) => s.type === 'line');

  const maxVal = useMemo(() => {
    let m = 0;
    for (const s of visibleSeries) {
      for (const v of s.values) {
        if (v > m) m = v;
      }
    }
    return m > 0 ? m : 100;
  }, [visibleSeries]);

  const hasAnyNonZero = useMemo(
    () => visibleSeries.some((s) => s.values.some((v) => v !== 0)),
    [visibleSeries],
  );

  if (model.buckets.length === 0 || !hasAnyNonZero) {
    return (
      <View style={styles.emptyBox}>
        <Text style={styles.emptyText}>No data for this period</Text>
      </View>
    );
  }

  const COL_W = model.buckets.length <= 8 ? 44 : model.buckets.length <= 16 ? 34 : 26;
  const CHART_H = 136;
  const TOP_PAD = 14;
  const BOT_PAD = 8;
  const PLOT_H = CHART_H - TOP_PAD - BOT_PAD;
  const totalW = Math.max(260, model.buckets.length * COL_W);

  const yPos = (val: number) => {
    const ratio = Math.min(Math.max(val / maxVal, 0), 1);
    return TOP_PAD + PLOT_H * (1 - ratio);
  };

  const LINE_COLORS = [lineColor, '#DC2626', '#9333EA'];

  return (
    <View style={styles.wrapper}>
      {summaryText ? <Text style={styles.summaryText}>{summaryText}</Text> : null}

      {/* Legend */}
      <View style={styles.legendRow}>
        {visibleSeries.map((s, idx) => (
          <View key={s.id} style={styles.legendItem}>
            <View
              style={[
                styles.legendDot,
                {
                  backgroundColor:
                    s.type === 'bar'
                      ? barColor
                      : LINE_COLORS[idx % LINE_COLORS.length],
                },
              ]}
            />
            <Text style={styles.legendText}>{s.label}</Text>
          </View>
        ))}
      </View>

      {/* Long-press Tooltip */}
      {tooltipIndex !== null && model.buckets[tooltipIndex] ? (
        <View style={styles.tooltipBanner}>
          <Text style={styles.tooltipTitle}>{model.buckets[tooltipIndex]!.label}: </Text>
          {visibleSeries.map((s) => (
            <Text key={s.id} style={styles.tooltipVal}>
              {s.label} {formatChartValue(s.values[tooltipIndex] ?? 0, model.unit)}{'  '}
            </Text>
          ))}
        </View>
      ) : null}

      <View style={styles.chartRow}>
        {/* Y-axis labels */}
        <View style={[styles.yAxis, { height: CHART_H }]}>
          <Text style={styles.yLabel}>{formatAxisLabel(maxVal, model.unit)}</Text>
          <Text style={styles.yLabel}>{formatAxisLabel(Math.round(maxVal / 2), model.unit)}</Text>
          <Text style={styles.yLabel}>0</Text>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ width: totalW, height: CHART_H + 24 }}>
            <View style={{ width: totalW, height: CHART_H, position: 'relative' }}>
              <View style={[styles.guideLine, { top: TOP_PAD }]} />
              <View style={[styles.guideLine, { top: TOP_PAD + PLOT_H / 2 }]} />
              <View style={[styles.guideLine, { top: TOP_PAD + PLOT_H }]} />

              {/* Bars */}
              {barSeries
                ? model.buckets.map((b, idx) => {
                    const val = barSeries.values[idx] ?? 0;
                    const barH = Math.max(2, Math.round((Math.min(Math.max(val / maxVal, 0), 1)) * PLOT_H));
                    const isSelected = selectedBucketKey === b.key;
                    const barW = Math.min(22, COL_W - 10);
                    return (
                      <View
                        key={`bar-${b.key}`}
                        style={{
                          position: 'absolute',
                          left: idx * COL_W + (COL_W - barW) / 2,
                          top: TOP_PAD + PLOT_H - barH,
                          width: barW,
                          height: barH,
                          borderTopLeftRadius: 5,
                          borderTopRightRadius: 5,
                          backgroundColor: isSelected ? '#EA580C' : barColor,
                          opacity: selectedBucketKey && !isSelected ? 0.45 : 1,
                        }}
                      />
                    );
                  })
                : null}

              {/* Lines */}
              {lineSeriesList.map((ls, lsIdx) => {
                const color = LINE_COLORS[lsIdx % LINE_COLORS.length]!;
                const pts = model.buckets.map((_, idx) => ({
                  x: idx * COL_W + COL_W / 2,
                  y: yPos(ls.values[idx] ?? 0),
                }));
                return (
                  <React.Fragment key={ls.id}>
                    {pts.slice(0, -1).map((pA, idx) => {
                      const pB = pts[idx + 1]!;
                      const dx = pB.x - pA.x;
                      const dy = pB.y - pA.y;
                      const len = Math.sqrt(dx * dx + dy * dy);
                      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
                      return (
                        <View
                          key={`seg-${ls.id}-${idx}`}
                          style={{
                            position: 'absolute',
                            left: (pA.x + pB.x) / 2 - len / 2,
                            top: (pA.y + pB.y) / 2 - 1.25,
                            width: len,
                            height: 2.5,
                            backgroundColor: color,
                            transform: [{ rotate: `${angle}deg` }],
                          }}
                        />
                      );
                    })}
                    {pts.map((pt, idx) => (
                      <View
                        key={`dot-${ls.id}-${idx}`}
                        style={{
                          position: 'absolute',
                          left: pt.x - 3.5,
                          top: pt.y - 3.5,
                          width: 7,
                          height: 7,
                          borderRadius: 3.5,
                          backgroundColor: color,
                          borderWidth: 1,
                          borderColor: '#FFFFFF',
                        }}
                      />
                    ))}
                  </React.Fragment>
                );
              })}

              {/* Touch columns for tap-to-filter & long-press tooltip */}
              {model.buckets.map((b, idx) => (
                <TouchableOpacity
                  key={`touch-${b.key}`}
                  style={{
                    position: 'absolute',
                    left: idx * COL_W,
                    top: 0,
                    width: COL_W,
                    height: CHART_H + 22,
                  }}
                  activeOpacity={0.7}
                  onPress={() => {
                    setTooltipIndex(null);
                    onSelectBucket?.(selectedBucketKey === b.key ? null : b.key);
                  }}
                  onLongPress={() => setTooltipIndex(idx)}
                />
              ))}
            </View>

            {/* X-axis labels */}
            <View style={{ flexDirection: 'row', height: 22 }}>
              {model.buckets.map((b) => {
                const isSelected = selectedBucketKey === b.key;
                return (
                  <View key={`lbl-${b.key}`} style={{ width: COL_W, alignItems: 'center', justifyContent: 'center' }}>
                    <Text
                      style={[
                        styles.xLabel,
                        isSelected && { color: '#EA580C', fontWeight: '800' },
                      ]}
                      numberOfLines={1}
                    >
                      {b.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        </ScrollView>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    marginTop: 8,
  },
  summaryText: {
    fontSize: 12,
    color: theme.colors.text.secondary,
    marginBottom: 6,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 8,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  tooltipBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: '#1E293B',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
  },
  tooltipTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  tooltipVal: {
    fontSize: 11,
    color: '#CBD5E1',
  },
  chartRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  yAxis: {
    width: 34,
    justifyContent: 'space-between',
    paddingTop: 8,
    paddingBottom: 4,
  },
  yLabel: {
    fontSize: 10,
    color: theme.colors.text.muted,
    textAlign: 'right',
    paddingRight: 4,
  },
  guideLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: '#E2E8F0',
  },
  xLabel: {
    fontSize: 10,
    color: theme.colors.text.muted,
    fontWeight: '600',
  },
  emptyBox: {
    height: 120,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
  },
  emptyText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.muted,
  },
});
