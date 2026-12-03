import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { PROTOCOL_HEADER, PROTOCOL_VERSION } from '@kirana/shared';
import { buildApp } from '../src/app.js';

describe('BE-08: X-Protocol-Version 426 Guard', () => {
  let app: FastifyInstance;

  before(async () => {
    app = buildApp({ logger: false });
    await app.ready();
  });

  after(async () => {
    await app.close();
  });

  it('rejects /sync/push with 426 UPGRADE_REQUIRED when X-Protocol-Version is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/sync/push',
      payload: { deviceId: 'dev-1', ops: [] },
    });

    assert.equal(res.statusCode, 426);
    const body = res.json();
    assert.equal(body.error.code, 'UPGRADE_REQUIRED');
  });

  it('rejects /sync/pull with 426 UPGRADE_REQUIRED when X-Protocol-Version is 0', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/sync/pull?cursor=0',
      headers: { [PROTOCOL_HEADER]: '0' },
    });

    assert.equal(res.statusCode, 426);
    const body = res.json();
    assert.equal(body.error.code, 'UPGRADE_REQUIRED');
  });

  it('allows valid X-Protocol-Version through to authentication check', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/sync/pull?cursor=0',
      headers: { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
    });

    assert.notEqual(res.statusCode, 426);
    assert.equal(res.statusCode, 401);
  });
});
