import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(__dirname, '../src');

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('BE-13 / SH-01: SQL Interpolation & PII Log Audit', () => {
  it('forbids unsafe ${ template interpolation inside SQL strings passed to query(', () => {
    const files = walkTsFiles(srcRoot);
    const bad: string[] = [];
    const safeFragments = new Set([
      "setClauses.join(', ')",
      'idx',
      'patch.setClause',
      "name !== undefined ? ', name = $5' : ''",
    ]);
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(/\.query\s*\(\s*`([\s\S]*?)`/g)) {
        for (const interp of m[1].matchAll(/\$\{([^}]+)\}/g)) {
          if (!safeFragments.has(interp[1].trim())) {
            bad.push(`${path.basename(f)}: \${${interp[1]}}`);
          }
        }
      }
    }
    assert.deepEqual(bad, []);
  });

  it('forbids logging raw tokens, PINs, passwords, or phones', () => {
    const files = walkTsFiles(srcRoot);
    const bad: string[] = [];
    const logPattern = /(console\.(log|warn|error)|\.log\.(info|warn|error|debug))\s*\(([^;]+)\)/g;
    const piiPattern = /\b(accessToken|refreshToken|passwordHash|rawToken|pin|phone|bill_no)\b/;

    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(logPattern)) {
        if (piiPattern.test(m[3] ?? '')) {
          bad.push(`${path.basename(f)}: ${m[0]}`);
        }
      }
    }
    assert.deepEqual(bad, []);
  });
});
