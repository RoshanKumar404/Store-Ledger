process.env.NODE_ENV = 'test';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildApp } from '../src/app.js';
import { getDbPool, closeDbPool, DatabaseMigrator } from '../src/db/index.js';
import { AuthResponseSchema } from '@kirana/shared';

describe('BE-04 / BE-05 / BE-06: Authentication Endpoints & Flow Invariants', () => {
  const pool = getDbPool();
  const migrator = new DatabaseMigrator(pool);
  let app: ReturnType<typeof buildApp>;

  before(async () => {
    await migrator.runPendingMigrations();
    app = buildApp();
    await app.ready();
  });

  after(async () => {
    await app.close();
    await closeDbPool();
  });

  const uniqueSuffix = () => crypto.randomBytes(4).toString('hex');

  describe('POST /auth/register (§BE-04)', () => {
    test('should successfully register a shop and OWNER user in one atomic transaction', async () => {
      const email = `owner_${uniqueSuffix()}@kiranaledger.in`;
      const payload = {
        email,
        password: 'ValidPassword123!',
        shopName: 'Gupta Kirana General Store',
      };

      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload,
      });

      assert.equal(res.statusCode, 201);
      const data = JSON.parse(res.payload);

      // Verify response contract matches shared AuthResponseSchema
      const validated = AuthResponseSchema.safeParse(data);
      assert.ok(
        validated.success,
        `Response should conform to AuthResponseSchema: ${JSON.stringify(validated)}`,
      );

      assert.equal(data.user.email, email.toLowerCase());
      assert.equal(data.user.role, 'OWNER');
      assert.equal(data.shop.name, 'Gupta Kirana General Store');
      assert.ok(data.accessToken);
      assert.ok(data.refreshToken);
      assert.equal(data.expiresIn, 900);
    });

    test('should reject registration with duplicate email address returning 409 Conflict', async () => {
      const email = `duplicate_${uniqueSuffix()}@kiranaledger.in`;
      const payload = {
        email,
        password: 'ValidPassword123!',
        shopName: 'Alpha Store',
      };

      const res1 = await app.inject({ method: 'POST', url: '/auth/register', payload });
      assert.equal(res1.statusCode, 201);

      const res2 = await app.inject({ method: 'POST', url: '/auth/register', payload });
      assert.equal(res2.statusCode, 409);
      const data = JSON.parse(res2.payload);
      assert.equal(data.error.code, 'CONFLICT');
    });

    test('should reject registration with a blacklisted common password returning 400 Validation', async () => {
      const payload = {
        email: `test_${uniqueSuffix()}@kiranaledger.in`,
        password: 'password123',
        shopName: 'Beta Store',
      };

      const res = await app.inject({ method: 'POST', url: '/auth/register', payload });
      assert.equal(res.statusCode, 400);
      const data = JSON.parse(res.payload);
      assert.equal(data.error.code, 'VALIDATION');
    });
  });

  describe('POST /auth/login & Uniform Error Timing (§BE-04, §8.3)', () => {
    test('should login successfully with valid credentials and return access and refresh tokens', async () => {
      const email = `login_${uniqueSuffix()}@kiranaledger.in`;
      const password = 'CorrectPassword2026!';

      await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password, shopName: 'Login Store' },
      });

      const res = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email, password },
      });

      assert.equal(res.statusCode, 200);
      const data = JSON.parse(res.payload);
      assert.ok(AuthResponseSchema.safeParse(data).success);
      assert.equal(data.user.email, email.toLowerCase());
    });

    test('should return identical 401 error shape for wrong password and unknown email (§8.3)', async () => {
      const email = `registered_${uniqueSuffix()}@kiranaledger.in`;
      await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password: 'RealPassword123!', shopName: 'Shop' },
      });

      // 1. Known email, wrong password
      const resWrongPass = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email, password: 'WrongPassword999!' },
      });

      // 2. Unknown email
      const resUnknownEmail = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: {
          email: `nonexistent_${uniqueSuffix()}@nowhere.com`,
          password: 'WrongPassword999!',
        },
      });

      assert.equal(resWrongPass.statusCode, 401);
      assert.equal(resUnknownEmail.statusCode, 401);

      const errWrongPass = JSON.parse(resWrongPass.payload);
      const errUnknown = JSON.parse(resUnknownEmail.payload);

      // Must be identical message and code
      assert.deepEqual(errWrongPass, errUnknown);
      assert.equal(errWrongPass.error.code, 'UNAUTHORIZED');
      assert.equal(errWrongPass.error.message, 'Invalid email or password');
    });
  });

  describe('POST /auth/refresh & 10-Second Grace Window (§BE-05)', () => {
    test('should rotate refresh token and issue new access token on valid refresh', async () => {
      const email = `refresh_${uniqueSuffix()}@kiranaledger.in`;
      const regRes = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password: 'StrongPassword123!', shopName: 'Refresh Store' },
      });
      const { refreshToken } = JSON.parse(regRes.payload);

      const res = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        payload: { refreshToken },
      });

      assert.equal(res.statusCode, 200);
      const data = JSON.parse(res.payload);
      assert.ok(data.accessToken);
      assert.ok(data.refreshToken);
      assert.notEqual(data.refreshToken, refreshToken, 'Refresh token must be rotated');
    });

    test('should allow retry inside 10-second grace window (recovering from dropped network packet)', async () => {
      const email = `grace_${uniqueSuffix()}@kiranaledger.in`;
      const regRes = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password: 'StrongPassword123!', shopName: 'Grace Store' },
      });
      const { refreshToken: tokenT1 } = JSON.parse(regRes.payload);

      // First use of tokenT1 -> rotates to tokenT2
      const res1 = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        payload: { refreshToken: tokenT1 },
      });
      assert.equal(res1.statusCode, 200);

      // Retry tokenT1 immediately (within 10s grace window)
      const resRetry = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        payload: { refreshToken: tokenT1 },
      });

      assert.equal(resRetry.statusCode, 200, 'Immediate retry within grace window should succeed');
      const dataRetry = JSON.parse(resRetry.payload);
      assert.ok(dataRetry.accessToken);
    });

    test('should revoke the entire family when a token is reused outside the grace window', async () => {
      const email = `reuse_${uniqueSuffix()}@kiranaledger.in`;
      const regRes = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password: 'StrongPassword123!', shopName: 'Reuse Store' },
      });
      const { refreshToken: tokenT1 } = JSON.parse(regRes.payload);

      // Rotate token
      const res1 = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        payload: { refreshToken: tokenT1 },
      });
      assert.equal(res1.statusCode, 200);
      const { refreshToken: tokenT2 } = JSON.parse(res1.payload);

      // Artificially age the used_at timestamp by 15 seconds in the database
      const client = await pool.connect();
      try {
        await client.query(
          "UPDATE refresh_token SET used_at = now() - interval '15 seconds' WHERE used_at IS NOT NULL",
        );
      } finally {
        client.release();
      }

      // Attacker replays tokenT1 after grace window
      const attackRes = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        payload: { refreshToken: tokenT1 },
      });
      assert.equal(attackRes.statusCode, 401);

      // Token family is now completely revoked, so tokenT2 should also be rejected!
      const legitimateRes = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        payload: { refreshToken: tokenT2 },
      });
      assert.equal(legitimateRes.statusCode, 401, 'Entire family must be revoked on replay attack');
    });
  });

  describe('POST /auth/logout (§BE-05)', () => {
    test('should revoke refresh token family on logout', async () => {
      const email = `logout_${uniqueSuffix()}@kiranaledger.in`;
      const regRes = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password: 'StrongPassword123!', shopName: 'Logout Store' },
      });
      const { refreshToken } = JSON.parse(regRes.payload);

      const logoutRes = await app.inject({
        method: 'POST',
        url: '/auth/logout',
        payload: { refreshToken },
      });
      assert.equal(logoutRes.statusCode, 200);

      // Attempting to refresh should fail
      const refreshRes = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        payload: { refreshToken },
      });
      assert.equal(refreshRes.statusCode, 401);
    });
  });

  describe('DELETE /account & Zero-Row Assertion (§BE-06)', () => {
    test('should cascade delete shop and all associated data, leaving zero rows', async () => {
      const email = `delete_${uniqueSuffix()}@kiranaledger.in`;
      const regRes = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password: 'StrongPassword123!', shopName: 'To Be Deleted Store' },
      });
      const { accessToken, user, shop } = JSON.parse(regRes.payload);

      // Insert mock customer and product for this shop
      const client = await pool.connect();
      try {
        await client.query(
          'INSERT INTO product (id, shop_id, name, unit, price_paise, low_stock_milli) VALUES ($1, $2, $3, $4, $5, $6)',
          [crypto.randomUUID(), shop.id, 'Atta 10kg', 'kg', 45000, 20000],
        );
        await client.query(
          'INSERT INTO customer (id, shop_id, name, phone) VALUES ($1, $2, $3, $4)',
          [crypto.randomUUID(), shop.id, 'Ramesh Kumar', '+919876543210'],
        );
      } finally {
        client.release();
      }

      // Delete account with password confirmation
      const delRes = await app.inject({
        method: 'DELETE',
        url: '/account',
        headers: {
          authorization: `Bearer ${accessToken}`,
        },
        payload: {
          password: 'StrongPassword123!',
        },
      });

      assert.equal(delRes.statusCode, 200);

      // Zero-Row Assertion across all tables for this shop (§BE-06)
      const verifyClient = await pool.connect();
      try {
        const checkTables = [
          'shop',
          'app_user',
          'product',
          'customer',
          'sale',
          'stock_movement',
          'ledger_entry',
          'change_log',
          'processed_op',
        ];

        for (const tbl of checkTables) {
          const idCol = tbl === 'shop' ? 'id' : 'shop_id';
          const r = await verifyClient.query(
            `SELECT COUNT(*) as count FROM ${tbl} WHERE ${idCol} = $1`,
            [shop.id],
          );
          assert.equal(
            Number(r.rows[0].count),
            0,
            `Table ${tbl} should have 0 rows remaining for shop ${shop.id}`,
          );
        }
      } finally {
        verifyClient.release();
      }
    });
  });
});
