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
  barColor = theme.colors.brand.accent,
  lineColor = theme.colors.brand.primary,
}: ChartViewProps) {
  const [tooltipIndex, setTooltipIndex] = useState<number | null>(null);

  const visibleSeries = useMemo(() => {
    if (!activeSeriesIds || activeSeriesIds.length === 0) return model.series;
    return model.series.filter((s) => activeSeriesIds.includes(s.id));
  }, [model.series, activeSeriesIds]);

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

  const COL_W = model.buckets.length <= 8 ? 48 : model.buckets.length <= 16 ? 36 : 28;
  const CHART_H = 140;
  const TOP_PAD = 16;
  const BOT_PAD = 10;
  const PLOT_H = CHART_H - TOP_PAD - BOT_PAD;
  const totalW = Math.max(260, model.buckets.length * COL_W);

  const yPos = (val: number) => {
    const ratio = Math.min(Math.max(val / maxVal, 0), 1);
    return TOP_PAD + PLOT_H * (1 - ratio);
  };

  const SERIES_COLORS = [barColor, lineColor, theme.colors.brand.amber];
  const SUB_STEPS = 6;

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
                { backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] },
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

      <View style={styles.chartCard}>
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

                {/* Smooth Sine-Wave Curves + Area Fill for primary series */}
                {visibleSeries.map((series, sIdx) => {
                  const color = SERIES_COLORS[sIdx % SERIES_COLORS.length]!;
                  const pts = model.buckets.map((_, idx) => ({
                    x: idx * COL_W + COL_W / 2,
                    y: yPos(series.values[idx] ?? 0),
                  }));

                  const curvePoints: Array<{ x: number; y: number }> = [];
                  for (let i = 0; i < pts.length - 1; i++) {
                    const p0 = pts[i]!;
                    const p1 = pts[i + 1]!;
                    for (let step = 0; step < SUB_STEPS; step++) {
                      const mu = step / SUB_STEPS;
                      const mu2 = (1 - Math.cos(mu * Math.PI)) / 2;
                      curvePoints.push({
                        x: p0.x + (p1.x - p0.x) * mu,
                        y: p0.y * (1 - mu2) + p1.y * mu2,
                      });
                    }
                  }
                  const lastPt = pts[pts.length - 1]!;
                  curvePoints.push({ x: lastPt.x, y: lastPt.y });

                  return (
                    <React.Fragment key={series.id}>
                      {sIdx === 0
                        ? curvePoints.map((cp, idx) => {
                            const fillH = Math.max(TOP_PAD + PLOT_H - cp.y, 0);
                            if (fillH <= 0) return null;
                            return (
                              <View
                                key={`area-${series.id}-${idx}`}
                                style={{
                                  position: 'absolute',
                                  left: cp.x - 2.5,
                                  top: cp.y,
                                  width: 5,
                                  height: fillH,
                                  backgroundColor: theme.colors.surface.chartFill,
                                }}
                              />
                            );
                          })
                        : null}

                      {curvePoints.slice(0, -1).map((pA, idx) => {
                        const pB = curvePoints[idx + 1]!;
                        const dx = pB.x - pA.x;
                        const dy = pB.y - pA.y;
                        const len = Math.sqrt(dx * dx + dy * dy);
                        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
                        return (
                          <View
                            key={`seg-${series.id}-${idx}`}
                            style={{
                              position: 'absolute',
                              left: (pA.x + pB.x) / 2 - len / 2,
                              top: (pA.y + pB.y) / 2 - 1.3,
                              width: len + 0.5,
                              height: 2.6,
                              backgroundColor: color,
                              transform: [{ rotate: `${angle}deg` }],
                            }}
                          />
                        );
                      })}

                      {pts.map((pt, idx) => {
                        const b = model.buckets[idx]!;
                        const isSelected = selectedBucketKey === b.key;
                        const r = isSelected ? 5.5 : 3.5;
                        return (
                          <View
                            key={`dot-${series.id}-${idx}`}
                            style={{
                              position: 'absolute',
                              left: pt.x - r,
                              top: pt.y - r,
                              width: r * 2,
                              height: r * 2,
                              borderRadius: r,
                              backgroundColor: isSelected ? theme.colors.brand.primary : color,
                              borderWidth: 1.5,
                              borderColor: theme.colors.surface.card,
                            }}
                          />
                        );
                      })}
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
                          isSelected && { color: theme.colors.brand.accent, fontWeight: '800' },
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
    backgroundColor: theme.colors.brand.primary,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
  },
  tooltipTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.inverse,
  },
  tooltipVal: {
    fontSize: 11,
    color: theme.colors.surface.input,
  },
  chartCard: {
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 6,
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
    backgroundColor: theme.colors.border.subtle,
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
    borderColor: theme.colors.border.default,
    backgroundColor: theme.colors.surface.card,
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
