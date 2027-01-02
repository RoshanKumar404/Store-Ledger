import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  Modal,
  ActivityIndicator,
  Image,
  SafeAreaView,
  Platform,
  StatusBar,
  TextInput,
} from 'react-native';
import type { ChartModel, Kpi, ReconCheck } from '@kirana/shared';
import { theme } from '../../theme/tokens';
import { ChartView } from './ChartView';

export interface ReportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
  flex?: number;
}

export interface ReportRow {
  id: string;
  bucketKey?: string;
  filterKeys?: string[];
  cells: Record<string, string>;
  badgeColor?: string;
  attachmentUri?: string | null;
  raw?: unknown;
}

export interface ReportMetricChip {
  id: string;
  label: string;
  seriesIds: string[];
}

export interface SubjectOption {
  id: string | null;
  label: string;
  subLabel?: string;
}

export interface ReportFilterState {
  fromMs: number;
  toMs: number;
  subjectId: string | null;
}

export interface ReportData {
  kpis: Kpi[];
  recon?: ReconCheck;
  chart: ChartModel;
  chartSummary?: string;
  metricChips?: ReportMetricChip[];
  columns: ReportColumn[];
  rows: ReportRow[];
}

export interface ReportDefinition {
  id: string;
  title: string;
  subjects?: SubjectOption[];
  searchSubjects?: (query: string) => Promise<SubjectOption[]>;
  allSubjectLabel?: string;
  subjectLabel?: string;
  drillDownSubjectOnRowPress?: boolean;
  clickableKpis?: boolean;
  load: (filters: ReportFilterState) => Promise<ReportData>;
  onRowPress?: (row: ReportRow) => void;
  onExport?: (filters: ReportFilterState, data: ReportData) => Promise<void>;
  onRebuildRollups?: () => Promise<void>;
}

interface ReportScreenProps {
  definition: ReportDefinition;
  initialFilters: ReportFilterState;
  onBack: () => void;
}

function formatDateChip(ms: number): string {
  return new Date(ms).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function ReportScreen({ definition, initialFilters, onBack }: ReportScreenProps) {
  const [filters, setFilters] = useState<ReportFilterState>(initialFilters);
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [activeChipId, setActiveChipId] = useState<string | null>(null);
  const [selectedBucketKey, setSelectedBucketKey] = useState<string | null>(null);
  const [selectedKpiId, setSelectedKpiId] = useState<string | null>(null);
  const [showSubjectPicker, setShowSubjectPicker] = useState<boolean>(false);
  const [subjectSearch, setSubjectSearch] = useState<string>('');
  const [searchedSubjects, setSearchedSubjects] = useState<SubjectOption[]>([]);
  const [selectedSubjectLabel, setSelectedSubjectLabel] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [previewImageUri, setPreviewImageUri] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await definition.load(filters);
      setData(res);
      if (res.metricChips && res.metricChips.length > 0 && !activeChipId) {
        setActiveChipId(res.metricChips[0]!.id);
      }
    } finally {
      setLoading(false);
    }
  }, [definition, filters, activeChipId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!showSubjectPicker || !definition.searchSubjects) return;
    const q = subjectSearch.trim();
    if (!q) {
      setSearchedSubjects([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const res = await definition.searchSubjects!(q);
      if (!cancelled) setSearchedSubjects(res);
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showSubjectPicker, subjectSearch, definition]);

  const activeSeriesIds = useMemo(() => {
    if (!data?.metricChips || data.metricChips.length === 0) return undefined;
    const chip = data.metricChips.find((c) => c.id === activeChipId) ?? data.metricChips[0];
    return chip?.seriesIds;
  }, [data?.metricChips, activeChipId]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    let rows = data.rows;
    if (selectedBucketKey) {
      rows = rows.filter((r) => r.bucketKey === selectedBucketKey);
    }
    if (selectedKpiId && definition.clickableKpis && selectedKpiId !== 'total') {
      rows = rows.filter((r) => r.filterKeys?.includes(selectedKpiId));
    }
    return rows;
  }, [data, selectedBucketKey, selectedKpiId, definition.clickableKpis]);

  const selectedSubject = useMemo(() => {
    if (selectedSubjectLabel) return { id: filters.subjectId, label: selectedSubjectLabel };
    if (!definition.subjects) return null;
    return (
      definition.subjects.find((s) => s.id === filters.subjectId) ??
      definition.subjects[0] ??
      null
    );
  }, [definition.subjects, filters.subjectId, selectedSubjectLabel]);

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <Text style={styles.title} numberOfLines={1}>
          {definition.title}
        </Text>
        {definition.onExport && data ? (
          <TouchableOpacity
            onPress={async () => {
              setIsExporting(true);
              try {
                await definition.onExport!(filters, data);
              } finally {
                setIsExporting(false);
              }
            }}
            disabled={isExporting}
            style={styles.exportBtn}
          >
            <Text style={styles.exportText}>{isExporting ? '...' : 'Export'}</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 52 }} />
        )}
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Subject Picker */}
        {definition.subjects || definition.searchSubjects ? (
          <TouchableOpacity
            style={styles.subjectPicker}
            onPress={() => {
              setSubjectSearch('');
              setSearchedSubjects([]);
              setShowSubjectPicker(true);
            }}
            activeOpacity={0.8}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.subjectName} numberOfLines={1}>
                {selectedSubject?.label || definition.allSubjectLabel || 'All'}
                {selectedSubject && 'subLabel' in selectedSubject && selectedSubject.subLabel
                  ? `  ${selectedSubject.subLabel}`
                  : ''}
              </Text>
            </View>
            <Text style={styles.chevron}>▾</Text>
          </TouchableOpacity>
        ) : null}

        {/* Date Range Bar */}
        <View style={styles.dateBar}>
          <Text style={styles.dateText}>
            From {formatDateChip(filters.fromMs)}
          </Text>
          <Text style={styles.dateText}>
            To {formatDateChip(filters.toMs)}
          </Text>
        </View>

        {loading && !data ? (
          <View style={styles.loaderBox}>
            <ActivityIndicator size="large" color={theme.colors.brand.primary} />
          </View>
        ) : data ? (
          <View style={{ opacity: loading ? 0.55 : 1 }}>
            {/* KPI 2x2 Grid */}
            <View style={styles.kpiGrid}>
              {data.kpis.map((k) => {
                const isSelectedKpi = Boolean(definition.clickableKpis && selectedKpiId === k.id);
                const valColor =
                  k.tone === 'positive'
                    ? theme.colors.status.positive
                    : k.tone === 'danger'
                      ? theme.colors.status.outOfStock
                      : k.tone === 'warning'
                        ? theme.colors.brand.amberDark
                        : theme.colors.text.primary;
                return (
                  <TouchableOpacity
                    key={k.id}
                    disabled={!definition.clickableKpis}
                    activeOpacity={0.75}
                    onPress={() =>
                      setSelectedKpiId((prev) => (prev === k.id ? null : k.id))
                    }
                    style={[
                      styles.kpiCard,
                      isSelectedKpi && styles.kpiCardSelected,
                    ]}
                  >
                    <Text style={styles.kpiLabel} numberOfLines={1}>
                      {k.label}
                    </Text>
                    <Text
                      style={[styles.kpiValue, { color: valColor }]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.7}
                    >
                      {k.valueText}
                    </Text>
                    {k.subText ? (
                      <Text style={styles.kpiSub} numberOfLines={1}>
                        {k.subText}
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Reconciliation Line */}
            {data.recon ? (
              <TouchableOpacity
                disabled={data.recon.ok || !definition.onRebuildRollups}
                onPress={async () => {
                  if (definition.onRebuildRollups) {
                    await definition.onRebuildRollups();
                    await loadData();
                  }
                }}
                style={[
                  styles.reconBox,
                  data.recon.ok ? styles.reconOk : styles.reconFail,
                ]}
              >
                <Text style={styles.reconText}>
                  {data.recon.ok
                    ? data.recon.label
                    : `Numbers do not add up (${data.recon.label}). Tap to rebuild.`}
                </Text>
              </TouchableOpacity>
            ) : null}

            {/* Metric Toggle Chips */}
            {data.metricChips && data.metricChips.length > 1 ? (
              <View style={styles.chipsRow}>
                {data.metricChips.map((chip) => {
                  const active = (activeChipId ?? data.metricChips![0]!.id) === chip.id;
                  return (
                    <TouchableOpacity
                      key={chip.id}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setActiveChipId(chip.id)}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {chip.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}

            {/* Dynamic Chart */}
            <ChartView
              model={data.chart}
              summaryText={data.chartSummary}
              activeSeriesIds={activeSeriesIds}
              selectedBucketKey={selectedBucketKey}
              onSelectBucket={setSelectedBucketKey}
            />

            {/* Table */}
            <View style={styles.tableCard}>
              <View style={styles.tableHeader}>
                {data.columns.map((col) => (
                  <Text
                    key={col.key}
                    style={[
                      styles.th,
                      { flex: col.flex ?? 1, textAlign: col.align ?? 'left' },
                    ]}
                  >
                    {col.label}
                  </Text>
                ))}
              </View>

              {filteredRows.length === 0 ? (
                <Text style={styles.emptyRowsText}>No records for this selection.</Text>
              ) : (
                filteredRows.map((row) => {
                  const canDrill =
                    Boolean(definition.onRowPress) ||
                    (Boolean(definition.drillDownSubjectOnRowPress) && filters.subjectId === null) ||
                    Boolean(row.attachmentUri);
                  return (
                    <TouchableOpacity
                      key={row.id}
                      disabled={!canDrill}
                      onPress={() => {
                        if (row.attachmentUri) {
                          setPreviewImageUri(row.attachmentUri);
                        } else if (definition.onRowPress) {
                          definition.onRowPress(row);
                        } else if (definition.drillDownSubjectOnRowPress && filters.subjectId === null) {
                          setSelectedBucketKey(null);
                          setSelectedSubjectLabel(row.cells.name || null);
                          setFilters((prev) => ({ ...prev, subjectId: row.id }));
                        }
                      }}
                      style={styles.tableRow}
                    >
                      {data.columns.map((col) => (
                        <Text
                          key={col.key}
                          style={[
                            styles.td,
                            { flex: col.flex ?? 1, textAlign: col.align ?? 'left' },
                          ]}
                          numberOfLines={1}
                        >
                          {row.cells[col.key] ?? ''}
                        </Text>
                      ))}
                    </TouchableOpacity>
                  );
                })
              )}
            </View>
            <Text style={styles.tableHint}>
              {selectedBucketKey
                ? 'Showing selected bucket only. Tap the highlighted bar again to clear.'
                : 'Tap a bar to filter rows for that period.'}
            </Text>
          </View>
        ) : null}
      </ScrollView>

      {/* Subject Picker Modal */}
      {definition.subjects || definition.searchSubjects ? (
        <Modal visible={showSubjectPicker} transparent animationType="slide">
          <View style={styles.modalOverlay}>
            <View style={styles.modalSheet}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>{definition.subjectLabel || 'Select'}</Text>
                <TouchableOpacity onPress={() => setShowSubjectPicker(false)}>
                  <Text style={styles.exportText}>Close</Text>
                </TouchableOpacity>
              </View>
              {definition.searchSubjects ? (
                <TextInput
                  style={styles.searchInput}
                  value={subjectSearch}
                  onChangeText={setSubjectSearch}
                  placeholder="Search by name, phone, or code..."
                  placeholderTextColor={theme.colors.text.muted}
                  autoFocus
                />
              ) : null}
              <ScrollView keyboardShouldPersistTaps="handled">
                {definition.searchSubjects ? (
                  <>
                    <TouchableOpacity
                      style={styles.subjectOptionRow}
                      onPress={() => {
                        setSelectedBucketKey(null);
                        setSelectedSubjectLabel(definition.allSubjectLabel || 'All');
                        setFilters((prev) => ({ ...prev, subjectId: null }));
                        setShowSubjectPicker(false);
                      }}
                    >
                      <Text style={styles.subjectOptionTitle}>
                        {definition.allSubjectLabel || 'All'}
                      </Text>
                    </TouchableOpacity>
                    {!subjectSearch.trim() ? (
                      <Text style={styles.searchHint}>
                        Type a name, phone, or code to search...
                      </Text>
                    ) : searchedSubjects.length === 0 ? (
                      <Text style={styles.searchHint}>No matching results.</Text>
                    ) : (
                      searchedSubjects.map((sub) => (
                        <TouchableOpacity
                          key={sub.id ?? 'all'}
                          style={styles.subjectOptionRow}
                          onPress={() => {
                            setSelectedBucketKey(null);
                            setSelectedSubjectLabel(sub.label);
                            setFilters((prev) => ({ ...prev, subjectId: sub.id }));
                            setShowSubjectPicker(false);
                          }}
                        >
                          <Text style={styles.subjectOptionTitle}>{sub.label}</Text>
                          {sub.subLabel ? (
                            <Text style={styles.subjectOptionSub}>{sub.subLabel}</Text>
                          ) : null}
                        </TouchableOpacity>
                      ))
                    )}
                  </>
                ) : (
                  (definition.subjects ?? []).map((sub) => (
                    <TouchableOpacity
                      key={sub.id ?? 'all'}
                      style={styles.subjectOptionRow}
                      onPress={() => {
                        setSelectedBucketKey(null);
                        setSelectedSubjectLabel(sub.label);
                        setFilters((prev) => ({ ...prev, subjectId: sub.id }));
                        setShowSubjectPicker(false);
                      }}
                    >
                      <Text style={styles.subjectOptionTitle}>{sub.label}</Text>
                      {sub.subLabel ? (
                        <Text style={styles.subjectOptionSub}>{sub.subLabel}</Text>
                      ) : null}
                    </TouchableOpacity>
                  ))
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      ) : null}
      <Modal
        visible={Boolean(previewImageUri)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewImageUri(null)}
      >
        <View style={styles.imagePreviewOverlay}>
          <View style={styles.imagePreviewHeader}>
            <Text style={styles.imagePreviewTitle}>Purchase bill</Text>
            <TouchableOpacity onPress={() => setPreviewImageUri(null)} accessibilityLabel="Close bill preview">
              <Text style={styles.imagePreviewClose}>Close</Text>
            </TouchableOpacity>
          </View>
          {previewImageUri ? (
            <Image source={{ uri: previewImageUri }} style={styles.imagePreview} resizeMode="contain" />
          ) : null}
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
  backBtn: {
    paddingVertical: 4,
    paddingRight: 8,
  },
  backText: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: theme.colors.text.primary,
    flex: 1,
    textAlign: 'center',
  },
  exportBtn: {
    paddingVertical: 4,
    paddingLeft: 8,
  },
  exportText: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.brand.accent,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 120,
  },
  subjectPicker: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
    backgroundColor: theme.colors.surface.card,
  },
  subjectName: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  chevron: {
    fontSize: 14,
    color: theme.colors.text.secondary,
    marginLeft: 8,
  },
  dateBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    backgroundColor: theme.colors.surface.card,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
  },
  dateText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  loaderBox: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  kpiCard: {
    width: '48.5%',
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 12,
    padding: 10,
  },
  kpiCardSelected: {
    borderColor: theme.colors.brand.accent,
    backgroundColor: theme.colors.brand.accentLight,
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  kpiValue: {
    fontSize: 18,
    fontWeight: '800',
    marginTop: 4,
  },
  kpiSub: {
    fontSize: 11,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  reconBox: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
  },
  reconOk: {
    backgroundColor: theme.colors.brand.amberLight,
    borderColor: theme.colors.brand.amber,
  },
  reconFail: {
    backgroundColor: theme.colors.status.dangerLight,
    borderColor: theme.colors.status.outOfStock,
  },
  reconText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.brand.amberDark,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    backgroundColor: theme.colors.surface.card,
  },
  chipActive: {
    backgroundColor: theme.colors.brand.primary,
    borderColor: theme.colors.brand.primary,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.secondary,
  },
  chipTextActive: {
    color: theme.colors.text.inverse,
    fontWeight: '700',
  },
  tableCard: {
    marginTop: 12,
    backgroundColor: theme.colors.surface.card,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    borderRadius: 12,
    overflow: 'hidden',
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surface.input,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border.default,
  },
  th: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.muted,
  },
  tableRow: {
    flexDirection: 'row',
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border.default,
  },
  td: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  emptyRowsText: {
    padding: 16,
    textAlign: 'center',
    fontSize: 12,
    color: theme.colors.text.muted,
  },
  tableHint: {
    fontSize: 11,
    color: theme.colors.text.muted,
    marginTop: 6,
  },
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
    maxHeight: '78%',
  },
  searchInput: {
    borderWidth: 1,
    borderColor: theme.colors.border.default,
    backgroundColor: theme.colors.surface.input,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: theme.colors.text.primary,
    marginBottom: 10,
  },
  searchHint: {
    paddingVertical: 14,
    fontSize: 13,
    color: theme.colors.text.muted,
    textAlign: 'center',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: theme.colors.text.primary,
  },
  subjectOptionRow: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
  },
  subjectOptionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  subjectOptionSub: {
    fontSize: 12,
    color: theme.colors.text.muted,
    marginTop: 2,
  },
  imagePreviewOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight ?? 24) : 24,
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  imagePreviewHeader: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  imagePreviewTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  imagePreviewClose: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    padding: 8,
  },
  imagePreview: {
    flex: 1,
    width: '100%',
  },
});
