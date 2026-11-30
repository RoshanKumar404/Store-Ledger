import { test, describe, after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { getDbPool, closeDbPool } from '../src/db/index.js';
import { buildApp } from '../src/app.js';
import { signAccessToken } from '../src/security/jwt.service.js';

describe('BE-23, BE-24 & BE-25: Staff Invites, Staff Login & Staff Management', () => {
  let app: FastifyInstance;
  const pool = getDbPool();

  const shopId = crypto.randomUUID();
  const ownerId = crypto.randomUUID();
  let ownerToken: string;

  before(async () => {
    app = buildApp();
    await app.ready();

    const client = await pool.connect();
    try {
      await client.query('INSERT INTO shop (id, name, last_seq) VALUES ($1, $2, 0)', [
        shopId,
        'Staff Test Wholesaler',
      ]);

      await client.query(
        'INSERT INTO app_user (id, shop_id, email, password_hash, role, active) VALUES ($1, $2, $3, $4, $5, true)',
        [ownerId, shopId, `owner_${shopId.slice(0, 8)}@test.com`, 'hash', 'OWNER'],
      );
    } finally {
      client.release();
    }

    ownerToken = signAccessToken({ userId: ownerId, shopId, role: 'OWNER' });
  });

  after(async () => {
    await app.close();
    await closeDbPool();
  });

  let inviteCode: string;
  let staffUsername: string;
  let staffId: string;
  let staffToken: string;

  test('should allow owner to create staff invite and reject non-owner (§BE-23)', async () => {
    // 1. Owner creates invite
    const res = await app.inject({
      method: 'POST',
      url: '/staff/invites',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        role: 'SALESMAN',
        permissions: {
          sell_credit: true,
          credit_limit_paise: 500000,
        },
      },
    });

    assert.equal(res.statusCode, 201);
    const body = JSON.parse(res.body);
    assert.ok(body.code, 'Should return invite code');
    assert.equal(body.code.length, 8, 'Invite code must be 8 characters');
    assert.equal(body.role, 'SALESMAN');
    inviteCode = body.code;

    // 2. Non-owner (dummy staff) token gets 401/403
    const dummySalesmanToken = signAccessToken({
      userId: crypto.randomUUID(),
      shopId,
      role: 'SALESMAN',
    });
    const forbiddenRes = await app.inject({
      method: 'POST',
      url: '/staff/invites',
      headers: { authorization: `Bearer ${dummySalesmanToken}` },
      payload: {
        role: 'STOREMAN',
      },
    });
    assert.equal(forbiddenRes.statusCode, 401, 'Non-owner must be rejected');
  });

  test('should allow staff to join using invite code (§BE-23)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/join',
      payload: {
        code: inviteCode,
        name: 'Ramu Kaka',
        pin: '123456',
        deviceId: 'phone_pixel_7',
      },
    });

    assert.equal(res.statusCode, 201);
    const body = JSON.parse(res.body);
    assert.ok(body.accessToken);
    assert.ok(body.refreshToken);
    assert.equal(body.user.role, 'SALESMAN');
    assert.ok(body.user.username.startsWith('ramukaka_'));
    assert.equal(body.user.permissions.sell_credit, true);
    assert.equal(body.user.permissions.credit_limit_paise, 500000);

    staffUsername = body.user.username;
    staffId = body.user.id;
    staffToken = body.accessToken;

    // Reusing the same code must fail with uniform error
    const reuseRes = await app.inject({
      method: 'POST',
      url: '/auth/join',
      payload: {
        code: inviteCode,
        name: 'Imposter',
        pin: '654321',
        deviceId: 'phone_unknown',
      },
    });
    assert.equal(reuseRes.statusCode, 401);
  });

  test('should allow staff to login with username and PIN (§BE-24)', async () => {
    // 1. Successful staff login
    const res = await app.inject({
      method: 'POST',
      url: '/auth/staff-login',
      payload: {
        username: staffUsername,
        pin: '123456',
        deviceId: 'phone_pixel_7',
      },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.ok(body.accessToken);
    assert.equal(body.user.username, staffUsername);

    // 2. Wrong PIN returns 401
    const wrongPinRes = await app.inject({
      method: 'POST',
      url: '/auth/staff-login',
      payload: {
        username: staffUsername,
        pin: '999999',
        deviceId: 'phone_pixel_7',
      },
    });
    assert.equal(wrongPinRes.statusCode, 401);

    // 3. Unknown username returns uniform 401
    const unknownRes = await app.inject({
      method: 'POST',
      url: '/auth/staff-login',
      payload: {
        username: 'nonexistent-user',
        pin: '123456',
        deviceId: 'phone_pixel_7',
      },
    });
    assert.equal(unknownRes.statusCode, 401);
  });

  test('should support staff management: list, update permissions, deactivate and audit logs (§BE-25)', async () => {
    // 1. Owner lists staff
    const listRes = await app.inject({
      method: 'GET',
      url: '/staff',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(listRes.statusCode, 200);
    const listBody = JSON.parse(listRes.body);
    assert.ok(listBody.staff.length >= 1);
    const member = listBody.staff.find((s: any) => s.id === staffId);
    assert.ok(member);
    assert.equal(member.username, staffUsername);
    assert.equal(member.active, true);

    // 2. Owner updates permissions (disable sell_credit)
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/staff/${staffId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        permissions: {
          sell_credit: false,
        },
      },
    });
    assert.equal(patchRes.statusCode, 200);
    const patchBody = JSON.parse(patchRes.body);
    assert.equal(patchBody.permissions.sell_credit, false);

    // 3. Owner resets PIN
    const resetRes = await app.inject({
      method: 'POST',
      url: `/staff/${staffId}/reset-pin`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(resetRes.statusCode, 200);
    const resetBody = JSON.parse(resetRes.body);
    assert.ok(resetBody.tempPin);
    assert.equal(resetBody.tempPin.length, 6);

    // Old PIN now fails
    const oldPinRes = await app.inject({
      method: 'POST',
      url: '/auth/staff-login',
      payload: {
        username: staffUsername,
        pin: '123456',
        deviceId: 'phone_pixel_7',
      },
    });
    assert.equal(oldPinRes.statusCode, 401);

    // New temp PIN succeeds
    const newPinRes = await app.inject({
      method: 'POST',
      url: '/auth/staff-login',
      payload: {
        username: staffUsername,
        pin: resetBody.tempPin,
        deviceId: 'phone_pixel_7',
      },
    });
    assert.equal(newPinRes.statusCode, 200);

    // 4. Owner deactivates staff member
    const deactRes = await app.inject({
      method: 'POST',
      url: `/staff/${staffId}/deactivate`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(deactRes.statusCode, 200);

    // Deactivated staff login is refused
    const deactLoginRes = await app.inject({
      method: 'POST',
      url: '/auth/staff-login',
      payload: {
        username: staffUsername,
        pin: resetBody.tempPin,
        deviceId: 'phone_pixel_7',
      },
    });
    assert.equal(deactLoginRes.statusCode, 401);

    // 5. Check audit logs
    const auditRes = await app.inject({
      method: 'GET',
      url: '/audit',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(auditRes.statusCode, 200);
    const auditBody = JSON.parse(auditRes.body);
    assert.ok(auditBody.logs.length >= 4);
    const actions = auditBody.logs.map((l: any) => l.action);
    assert.ok(actions.includes('STAFF_INVITE_CREATE'));
    assert.ok(actions.includes('STAFF_JOIN'));
    assert.ok(actions.includes('STAFF_UPDATE'));
    assert.ok(actions.includes('STAFF_DEACTIVATE'));
    assert.ok(actions.includes('STAFF_RESET_PIN'));
  });
});
