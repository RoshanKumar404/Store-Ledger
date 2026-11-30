process.env.NODE_ENV = 'test';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';

describe('BE-19: Privacy Policy & Account Deletion Pages (§BE-19)', () => {
  let app: ReturnType<typeof buildApp>;

  before(async () => {
    app = buildApp();
    await app.ready();
  });

  after(async () => {
    await app.close();
  });

  test('GET /privacy should return 200 OK with compliant HTML privacy policy', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/privacy',
    });

    assert.equal(res.statusCode, 200);
    assert.ok(res.headers['content-type']?.includes('text/html'));
    
    const body = res.payload;
    assert.ok(body.includes('Kirana Ledger Privacy Policy'));
    assert.ok(body.includes('Information We Collect'));
    assert.ok(body.includes('Customer Ledger (Udhaar Khata)'));
    assert.ok(body.includes('Argon2id'));
    assert.ok(body.includes('Data Retention & Cleanup'));
    assert.ok(body.includes('/deletion'));
  });

  test('GET /deletion should return 200 OK with in-app flow and contact deletion options', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/deletion',
    });

    assert.equal(res.statusCode, 200);
    assert.ok(res.headers['content-type']?.includes('text/html'));

    const body = res.payload;
    assert.ok(body.includes('Kirana Ledger Account & Data Deletion'));
    assert.ok(body.includes('Method 1: In-App Immediate Deletion'));
    assert.ok(body.includes('Method 2: Deletion Request via Email'));
    assert.ok(body.includes('support@kiranaledger.in'));
    assert.ok(body.includes('What Data Is Deleted'));
  });
});
