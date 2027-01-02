import { useState, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  Modal,
} from 'react-native';
import { getIstDayStart, getIstDayEnd } from '@kirana/shared';
import { theme } from '../../theme/tokens';

interface DateRangeCalendarModalProps {
  visible: boolean;
  minDateMs: number;
  initialFromMs: number;
  initialToMs: number;
  onClose: () => void;
  onApply: (fromMs: number, toMs: number) => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

export function DateRangeCalendarModal({
  visible,
  minDateMs,
  initialFromMs,
  initialToMs,
  onClose,
  onApply,
}: DateRangeCalendarModalProps) {
  const now = useMemo(() => new Date(), []);
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth() + 1;
  const todayEndMs = getIstDayEnd(Date.now());
  const minDayStartMs = getIstDayStart(minDateMs);

  const minIst = useMemo(() => new Date(minDayStartMs + 19_800_000), [minDayStartMs]);
  const minYear = minIst.getUTCFullYear();
  const minMonth = minIst.getUTCMonth() + 1;

  const [viewYear, setViewYear] = useState(nowYear);
  const [viewMonth, setViewMonth] = useState(nowMonth);
  const [pickStartMs, setPickStartMs] = useState<number>(Math.max(initialFromMs, minDayStartMs));
  const [pickEndMs, setPickEndMs] = useState<number>(Math.min(initialToMs, todayEndMs));
  const [pickingEnd, setPickingEnd] = useState(false);

  const canGoPrev = viewYear > minYear || (viewYear === minYear && viewMonth > minMonth);
  const canGoNext = viewYear < nowYear || (viewYear === nowYear && viewMonth < nowMonth);

  const cells = useMemo(() => {
    const firstDow = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
    const list: Array<{ day: number | null; startMs: number; endMs: number; disabled: boolean }> = [];
    for (let i = 0; i < firstDow; i++) {
      list.push({ day: null, startMs: 0, endMs: 0, disabled: true });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const startMs = Date.UTC(viewYear, viewMonth - 1, d, 0, 0, 0) - 19_800_000;
      const endMs = Date.UTC(viewYear, viewMonth - 1, d, 23, 59, 59, 999) - 19_800_000;
      const disabled = endMs < minDayStartMs || startMs > todayEndMs;
      list.push({ day: d, startMs, endMs, disabled });
    }
    return list;
  }, [viewYear, viewMonth, minDayStartMs, todayEndMs]);

  const handleDayTap = (startMs: number, endMs: number) => {
    if (!pickingEnd) {
      setPickStartMs(startMs);
      setPickEndMs(endMs);
      setPickingEnd(true);
    } else {
      if (startMs < pickStartMs) {
        setPickEndMs(getIstDayEnd(pickStartMs));
        setPickStartMs(startMs);
      } else {
        setPickEndMs(endMs);
      }
      setPickingEnd(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>Select Date Range</Text>
          <Text style={styles.subtitle}>
            {new Date(pickStartMs).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
            {' — '}
            {new Date(pickEndMs).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
          </Text>

          {/* Month Nav */}
          <View style={styles.monthNav}>
            <TouchableOpacity
              disabled={!canGoPrev}
              onPress={() => {
                if (!canGoPrev) return;
                if (viewMonth === 1) {
                  setViewMonth(12);
                  setViewYear((y) => y - 1);
                } else {
                  setViewMonth((m) => m - 1);
                }
              }}
              style={[styles.navBtn, !canGoPrev && { opacity: 0.3 }]}
            >
              <Text style={styles.navText}>‹</Text>
            </TouchableOpacity>
            <Text style={styles.monthTitle}>
              {MONTH_NAMES[viewMonth - 1]} {viewYear}
            </Text>
            <TouchableOpacity
              disabled={!canGoNext}
              onPress={() => {
                if (!canGoNext) return;
                if (viewMonth === 12) {
                  setViewMonth(1);
                  setViewYear((y) => y + 1);
                } else {
                  setViewMonth((m) => m + 1);
                }
              }}
              style={[styles.navBtn, !canGoNext && { opacity: 0.3 }]}
            >
              <Text style={styles.navText}>›</Text>
            </TouchableOpacity>
          </View>

          {/* Weekday Headers */}
          <View style={styles.weekRow}>
            {WEEKDAYS.map((w) => (
              <Text key={w} style={styles.weekLabel}>
                {w}
              </Text>
            ))}
          </View>

          {/* Calendar Grid */}
          <View style={styles.grid}>
            {cells.map((c, idx) => {
              if (c.day === null) {
                return <View key={`empty-${idx}`} style={styles.dayCell} />;
              }
              const inRange = c.startMs >= pickStartMs && c.endMs <= pickEndMs;
              const isEdge =
                getIstDayStart(c.startMs) === getIstDayStart(pickStartMs) ||
                getIstDayStart(c.startMs) === getIstDayStart(pickEndMs);
              return (
                <TouchableOpacity
                  key={`day-${c.day}`}
                  disabled={c.disabled}
                  onPress={() => handleDayTap(c.startMs, c.endMs)}
                  style={[
                    styles.dayCell,
                    inRange && styles.dayInRange,
                    isEdge && styles.dayEdge,
                    c.disabled && { opacity: 0.28 },
                  ]}
                >
                  <Text
                    style={[
                      styles.dayText,
                      inRange && styles.dayTextInRange,
                      isEdge && styles.dayTextEdge,
                    ]}
                  >
                    {c.day}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.actions}>
            <TouchableOpacity style={[styles.btn, styles.btnCancel]} onPress={onClose}>
              <Text style={styles.btnCancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btn, styles.btnApply]}
              onPress={() => {
                onApply(pickStartMs, pickEndMs);
                onClose();
              }}
            >
              <Text style={styles.btnApplyText}>Apply</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: theme.colors.surface.overlay,
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: theme.colors.surface.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.colors.border.default,
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
    color: theme.colors.text.primary,
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.brand.accent,
    marginTop: 4,
    marginBottom: 12,
  },
  monthNav: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  navBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: theme.colors.surface.input,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navText: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  monthTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: theme.colors.text.primary,
  },
  weekRow: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  weekLabel: {
    width: '14.28%',
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.text.muted,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  dayCell: {
    width: '14.28%',
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  dayInRange: {
    backgroundColor: theme.colors.brand.accentLight,
  },
  dayEdge: {
    backgroundColor: theme.colors.brand.accent,
  },
  dayText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text.primary,
  },
  dayTextInRange: {
    color: theme.colors.brand.accentDark,
    fontWeight: '700',
  },
  dayTextEdge: {
    color: theme.colors.text.inverse,
    fontWeight: '800',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  btn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  btnCancel: {
    backgroundColor: theme.colors.surface.input,
  },
  btnCancelText: {
    fontWeight: '700',
    color: theme.colors.text.primary,
  },
  btnApply: {
    backgroundColor: theme.colors.brand.primary,
  },
  btnApplyText: {
    fontWeight: '700',
    color: theme.colors.text.inverse,
  },
});
