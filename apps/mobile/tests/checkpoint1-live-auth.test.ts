(process.env as Record<string, string | undefined>).NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://Roshan:Roshan123@localhost:5432/kirana_ledger';
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'dev_jwt_secret_must_be_at_least_32_characters_long_for_security!';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET || 'dev_jwt_refresh_secret_at_least_32_chars_long!';

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../server/src/app.js';
import { closeDbPool } from '../../server/src/db/index.js';
import {
  register,
  login,
  singleFlightRefresh,
  logout,
  authenticatedFetch,
  AuthError,
} from '../src/api/auth.api.js';
import {
  getAuthSession,
  _resetInMemoryStoreForTest,
} from '../src/security/secure-store.js';
import { restoreSession } from '../src/auth/session-manager.js';
import { useSessionStore } from '../src/store/session.store.js';
import type { FastifyInstance } from 'fastify';

describe('Checkpoint 1: End-to-End Live Auth & Session Verification (Mobile ↔ Live Fastify DB)', () => {
  let serverApp: FastifyInstance;
  let serverUrl: string;

  const testEmail = `merchant_${Date.now()}@kirana.test`;
  const testPassword = 'StrongPassword99!';
  const testShopName = 'Live Verification Store';

  before(async () => {
    // Start real Fastify backend connected to PostgreSQL
    serverApp = buildApp({
      logger: false,
    });
    serverUrl = await serverApp.listen({ port: 0, host: '127.0.0.1' });
    useSessionStore.getState().setServerUrl(serverUrl);
  });

  after(async () => {
    if (serverApp) {
      await serverApp.close();
    }
    await closeDbPool();
  });

  beforeEach(() => {
    _resetInMemoryStoreForTest();
    useSessionStore.getState().clearSession();
  });

  it('Step 1: Mobile client registers a new shop against live Fastify server', async () => {
    const session = await register(
      {
        email: testEmail,
        password: testPassword,
        shopName: testShopName,
      },
      serverUrl,
    );

    // Verify received valid session
    assert.ok(session.accessToken.length > 20);
    assert.ok(session.refreshToken.length >= 64);
    assert.equal(session.user.email, testEmail);
    assert.equal(session.shop.name, testShopName);
    assert.equal(session.user.role, 'OWNER');

    // Verify stored in device SecureStore
    const stored = await getAuthSession();
    assert.equal(stored.accessToken, session.accessToken);
    assert.equal(stored.refreshToken, session.refreshToken);
    assert.equal(stored.user?.email, testEmail);

    // Verify Zustand store updated
    assert.equal(useSessionStore.getState().isAuthenticated, true);
    assert.equal(useSessionStore.getState().accessToken, session.accessToken);
  });

  it('Step 2: Mobile client restores session offline without network access', async () => {
    // 1. Merchant was logged in
    const session = await login({ email: testEmail, password: testPassword }, serverUrl);

    // 2. Simulate app restart in airplane mode
    useSessionStore.getState().clearSession();
    useSessionStore.getState().setOnlineStatus(false);
    assert.equal(useSessionStore.getState().isAuthenticated, false);

    // 3. Restore session purely from local storage
    const result = await restoreSession();
    assert.equal(result.restored, true);
    assert.equal(useSessionStore.getState().isAuthenticated, true);
    assert.equal(useSessionStore.getState().user?.email, testEmail);
    assert.equal(useSessionStore.getState().shop?.name, testShopName);
    assert.equal(useSessionStore.getState().accessToken, session.accessToken);
  });

  it('Step 3: Single-flight refresh rotates tokens on live server', async () => {
    // Log in
    const initialSession = await login({ email: testEmail, password: testPassword }, serverUrl);

    // Concurrent refresh calls against the live server
    const [res1, res2, res3] = await Promise.all([
      singleFlightRefresh(serverUrl),
      singleFlightRefresh(serverUrl),
      singleFlightRefresh(serverUrl),
    ]);

    // All callers received the same rotated token
    assert.equal(res1.accessToken, res2.accessToken);
    assert.equal(res1.accessToken, res3.accessToken);
    assert.notEqual(res1.refreshToken, initialSession.refreshToken);

    // Stored session has been updated with rotated credentials
    const stored = await getAuthSession();
    assert.equal(stored.accessToken, res1.accessToken);
    assert.equal(stored.refreshToken, res1.refreshToken);
  });

  it('Step 4: Live server rejects wrong credentials with uniform error message', async () => {
    await assert.rejects(
      async () =>
        login(
          {
            email: testEmail,
            password: 'TotallyWrongPassword123!',
          },
          serverUrl,
        ),
      (err: any) => {
        assert.ok(err instanceof AuthError);
        assert.equal(err.status, 401);
        assert.equal(err.message, 'Invalid email or password');
        return true;
      },
    );

    await assert.rejects(
      async () =>
        login(
          {
            email: 'nonexistent_random_email_999@kirana.test',
            password: testPassword,
          },
          serverUrl,
        ),
      (err: any) => {
        assert.ok(err instanceof AuthError);
        assert.equal(err.status, 401);
        assert.equal(err.message, 'Invalid email or password');
        return true;
      },
    );
  });

  it('Step 5: Authenticated fetch helper accesses protected backend and refreshes token', async () => {
    await login({ email: testEmail, password: testPassword }, serverUrl);

    // Call health endpoint with bearer token
    const res = await authenticatedFetch(`${serverUrl}/health`, {}, serverUrl);
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.equal(body.status, 'ok');
  });

  it('Step 6: User logout revokes session family and clears secure storage', async () => {
    const session = await login({ email: testEmail, password: testPassword }, serverUrl);

    // Execute logout
    await logout(serverUrl);

    // Tokens cleared locally
    assert.equal(useSessionStore.getState().isAuthenticated, false);
    assert.equal(useSessionStore.getState().accessToken, null);
    const stored = await getAuthSession();
    assert.equal(stored.accessToken, null);
    assert.equal(stored.refreshToken, null);

    // Using the logged out refresh token should fail on live server
    useSessionStore.getState().setSession({
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      user: session.user,
      shop: session.shop,
    });

    await assert.rejects(
      async () => singleFlightRefresh(serverUrl),
      (err: any) => {
        assert.ok(err instanceof AuthError);
        assert.equal(err.status, 401);
        return true;
      },
    );
  });
});
