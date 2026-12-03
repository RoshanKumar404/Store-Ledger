import { PROTOCOL_VERSION } from '@kirana/shared';
import { useSessionStore } from '../store/session.store';

export interface HealthResponse {
  status: 'ok';
  timestamp: number;
  uptime: number;
  version: number;
}

export interface HealthCheckResult {
  ok: boolean;
  latencyMs: number;
  data?: HealthResponse;
  error?: string;
  isVersionCompatible: boolean;
}

/**
 * Pings backend /health endpoint to verify network availability and protocol compatibility.
 * Consumed by app bootstrap (§FE-01) and Sync Health diagnostics (§FE-19).
 */
export async function checkServerHealth(
  overrideUrl?: string,
  timeoutMs = 5000,
): Promise<HealthCheckResult> {
  const baseUrl = overrideUrl || useSessionStore.getState().serverUrl;
  const targetUrl = `${baseUrl.replace(/\/+$/, '')}/health`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startTime = Date.now();

  try {
    const response = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Protocol-Version': String(PROTOCOL_VERSION),
      },
      signal: controller.signal,
    });

    const latencyMs = Date.now() - startTime;
    clearTimeout(timer);

    if (!response.ok) {
      return {
        ok: false,
        latencyMs,
        isVersionCompatible: false,
        error: `Server returned HTTP ${response.status} ${response.statusText}`,
      };
    }

    const data = (await response.json()) as HealthResponse;
    const isVersionCompatible = data.version === PROTOCOL_VERSION;

    return {
      ok: true,
      latencyMs,
      data,
      isVersionCompatible,
    };
  } catch (err: unknown) {
    clearTimeout(timer);
    const latencyMs = Date.now() - startTime;
    const message = err instanceof Error ? err.message : 'Unknown network failure';

    return {
      ok: false,
      latencyMs,
      isVersionCompatible: false,
      error: message,
    };
  }
}

export interface HealthRttSummary {
  medianMs: number;
  worstMs: number;
  okCount: number;
  totalCount: number;
}

export interface DeviceHealthDiagnostics {
  standbyBucket: string;
  dnsMs: number | null;
  connectionType: string;
  isMetered: boolean | null;
}

/**
 * Calls /health N times (default 20) and returns median and worst RTT (§FE-19).
 */
export async function measureHealthRtt(
  overrideUrl?: string,
  count = 20,
  probeFn: (url?: string) => Promise<HealthCheckResult> = checkServerHealth,
): Promise<HealthRttSummary> {
  const latencies: number[] = [];
  let okCount = 0;

  for (let i = 0; i < count; i++) {
    const res = await probeFn(overrideUrl);
    latencies.push(res.latencyMs);
    if (res.ok) okCount++;
  }

  const sorted = [...latencies].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianMs =
    sorted.length === 0
      ? 0
      : sorted.length % 2 === 1
        ? sorted[mid]!
        : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
  const worstMs = sorted.length > 0 ? sorted[sorted.length - 1]! : 0;

  return { medianMs, worstMs, okCount, totalCount: count };
}

/**
 * Reads Android DeviceHealth native diagnostics with safe JS fallback (§FE-19).
 */
export async function getDeviceHealthDiagnostics(
  serverUrl: string,
): Promise<DeviceHealthDiagnostics> {
  let host = '';
  try {
    host = new URL(serverUrl).hostname;
  } catch {
    host = serverUrl.replace(/^https?:\/\//, '').split('/')[0]?.split(':')[0] ?? '';
  }

  try {
    // Dynamic require keeps Node test suites independent of React Native runtime
    const rn = require('react-native') as {
      NativeModules?: { DeviceHealth?: { getHealthInfo: (h: string) => Promise<DeviceHealthDiagnostics> } };
    };
    if (rn?.NativeModules?.DeviceHealth?.getHealthInfo) {
      return await rn.NativeModules.DeviceHealth.getHealthInfo(host);
    }
  } catch {
    // Fallback when running outside native Android build
  }

  return {
    standbyBucket: 'UNAVAILABLE_JS',
    dnsMs: null,
    connectionType: 'UNKNOWN',
    isMetered: null,
  };
}
