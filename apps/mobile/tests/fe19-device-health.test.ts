import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { measureHealthRtt, getDeviceHealthDiagnostics } from '../src/api/health.api';
import { recordSyncRun, getRecentSyncRuns } from '../src/services/sync.service';

describe('FE-19: Device Health Diagnostics, 20x RTT & Sync Run History', () => {
  it('computes median and worst RTT across 20 /health probes', async () => {
    let idx = 0;
    const latencies = [10, 20, 30, 40, 50, 15, 25, 35, 45, 55, 12, 22, 32, 42, 52, 18, 28, 38, 48, 200];
    const summary = await measureHealthRtt('https://example.test', 20, async () => {
      const latencyMs = latencies[idx++]!;
      return { ok: true, latencyMs, isVersionCompatible: true };
    });

    assert.equal(summary.totalCount, 20);
    assert.equal(summary.okCount, 20);
    assert.equal(summary.worstMs, 200);
    assert.equal(summary.medianMs, 34); // sorted[9]=32, sorted[10]=35 -> round(33.5) = 34
  });

  it('falls back gracefully when DeviceHealth native module is unavailable in JS/Node', async () => {
    const diag = await getDeviceHealthDiagnostics('https://kirana-ledger.onrender.com');
    assert.equal(diag.standbyBucket, 'UNAVAILABLE_JS');
    assert.equal(diag.dnsMs, null);
  });

  it('caps recorded sync runs at 50 entries newest-first', () => {
    for (let i = 0; i < 60; i++) {
      recordSyncRun({ at: 1000 + i, ok: true, pushed: i, pulled: 0, rejected: 0 });
    }
    const runs = getRecentSyncRuns();
    assert.equal(runs.length, 50);
    assert.equal(runs[0]!.pushed, 59);
    assert.equal(runs[49]!.pushed, 10);
  });
});
