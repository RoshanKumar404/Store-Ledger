import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(__dirname, '../src');

function walkSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkSourceFiles(full));
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

describe('FE-21: Mobile PII & Token Log Audit', () => {
  it('forbids logging tokens, PINs, passwords, phones, or bill contents in console calls', () => {
    const files = walkSourceFiles(srcRoot);
    const bad: string[] = [];
    const logPattern = /console\.(log|warn|error|info|debug)\s*\(([^;]+)\)/g;
    const piiPattern = /\b(accessToken|refreshToken|password|pin|phone|billNo|bill_no)\b/;

    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(logPattern)) {
        if (piiPattern.test(m[2] ?? '')) {
          bad.push(`${path.basename(f)}: ${m[0]}`);
        }
      }
    }
    assert.deepEqual(bad, []);
  });
});
