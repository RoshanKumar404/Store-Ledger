import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  saveAuthSession,
  getAuthSession,
  saveTokens,
  clearAuthSession,
  _resetInMemoryStoreForTest,
} from '../src/security/secure-store';
import { useSessionStore } from '../src/store/session.store';
import { restoreSession } from '../src/auth/session-manager';
import { login, singleFlightRefresh, logout, AuthError } from '../src/api/auth.api';
import { createTestDatabase } from '../src/db/testing';
import type { AuthResponse } from '@kirana/shared';

describe('FE-03: Mobile Auth Screens, Secure Storage & Session Lifecycle', () => {
  const sampleAuthResponse: AuthResponse = {
    accessToken: 'test_access_jwt_token_123',
    refreshToken: 'test_refresh_random_hex_456',
    expiresIn: 900,
    user: {
      id: '550e8400-e29b-41d4-a716-446655440001',
      shopId: '550e8400-e29b-41d4-a716-446655440002',
      email: 'gupta.store@kirana.local',
      role: 'OWNER',
    },
    shop: {
      id: '550e8400-e29b-41d4-a716-446655440002',
      name: 'Gupta Kirana & Provisions',
    },
  };

  beforeEach(() => {
    _resetInMemoryStoreForTest();
    useSessionStore.getState().clearSession();
  });

  afterEach(() => {
    _resetInMemoryStoreForTest();
    useSessionStore.getState().clearSession();
  });

  // --------------------------------------------------------------------------
  // 1. Keystore-backed Secure Storage
  // --------------------------------------------------------------------------
  describe('SecureStore Credential Storage (§FE-03 / §8.5)', () => {
    it('should persist and retrieve complete auth session from secure storage', async () => {
      await saveAuthSession(sampleAuthResponse);

      const stored = await getAuthSession();
      assert.equal(stored.accessToken, sampleAuthResponse.accessToken);
      assert.equal(stored.refreshToken, sampleAuthResponse.refreshToken);
      assert.deepEqual(stored.user, sampleAuthResponse.user);
      assert.deepEqual(stored.shop, sampleAuthResponse.shop);
    });

    it('should update access token and rotated refresh token independently', async () => {
      await saveAuthSession(sampleAuthResponse);

      const newAccessToken = 'new_rotated_access_token_789';
      const newRefreshToken = 'new_rotated_refresh_token_abc';
      await saveTokens(newAccessToken, newRefreshToken);

      const stored = await getAuthSession();
      assert.equal(stored.accessToken, newAccessToken);
      assert.equal(stored.refreshToken, newRefreshToken);
      // User and shop details should remain preserved
      assert.deepEqual(stored.user, sampleAuthResponse.user);
      assert.deepEqual(stored.shop, sampleAuthResponse.shop);
    });

    it('should clear stored credentials on clearAuthSession without leaving artifacts', async () => {
      await saveAuthSession(sampleAuthResponse);
      await clearAuthSession();

      const stored = await getAuthSession();
      assert.equal(stored.accessToken, null);
      assert.equal(stored.refreshToken, null);
      assert.equal(stored.user, null);
      assert.equal(stored.shop, null);
    });
  });

  // --------------------------------------------------------------------------
  // 2. Offline Session Restoration (Acceptance Criteria 1 & 2)
  // --------------------------------------------------------------------------
  describe('Offline Session Restore on Launch (Acceptance Criteria)', () => {
    it('Acceptance Criterion 1: Login survives an app restart', async () => {
      // 1. Merchant logs in and credentials are saved to Keystore
      await saveAuthSession(sampleAuthResponse);

      // 2. Simulate app termination: Zustand in-memory state is completely reset
      useSessionStore.getState().clearSession();
      assert.equal(useSessionStore.getState().isAuthenticated, false);
      assert.equal(useSessionStore.getState().user, null);

      // 3. App restarts: restoreSession is triggered
      const result = await restoreSession();

      // 4. Verify session is restored
      assert.equal(result.restored, true);
      assert.equal(useSessionStore.getState().isAuthenticated, true);
      assert.equal(useSessionStore.getState().user?.email, sampleAuthResponse.user.email);
      assert.equal(useSessionStore.getState().shop?.name, sampleAuthResponse.shop.name);
      assert.equal(useSessionStore.getState().accessToken, sampleAuthResponse.accessToken);
    });

    it('Acceptance Criterion 2: The app opens in airplane mode when already logged in', async () => {
      // Store session beforehand
      await saveAuthSession(sampleAuthResponse);
      useSessionStore.getState().clearSession();

      // Set store to offline (airplane mode)
      useSessionStore.getState().setOnlineStatus(false);
      assert.equal(useSessionStore.getState().isOnline, false);

      // Restore session must succeed purely from local storage without network
      const result = await restoreSession();
      assert.equal(result.restored, true);
      assert.equal(useSessionStore.getState().isAuthenticated, true);
      assert.equal(useSessionStore.getState().isOnline, false);
      assert.equal(useSessionStore.getState().syncStatus, 'OFFLINE');
    });

    it('should return restored: false when no session is stored', async () => {
      const result = await restoreSession();
      assert.equal(result.restored, false);
      assert.equal(useSessionStore.getState().isAuthenticated, false);
    });
  });

  // --------------------------------------------------------------------------
  // 3. Single-Flight Token Refresh (§BE-05 / §FE-03 / Spec v2 #3)
  // --------------------------------------------------------------------------
  describe('Single-Flight Refresh Wrapper', () => {
    const originalFetch = globalThis.fetch;

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it('should collapse concurrent refresh calls into exactly ONE network request', async () => {
      // Initialize store with active session
      useSessionStore.getState().setSession({
        accessToken: 'expired_access_token',
        refreshToken: 'valid_refresh_token_123',
        user: sampleAuthResponse.user,
        shop: sampleAuthResponse.shop,
      });
      await saveAuthSession({
        ...sampleAuthResponse,
        accessToken: 'expired_access_token',
        refreshToken: 'valid_refresh_token_123',
      });

      let refreshNetworkCallCount = 0;

      // Mock fetch for /auth/refresh
      globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
        const urlStr = String(input);
        if (urlStr.includes('/auth/refresh')) {
          refreshNetworkCallCount++;
          // Simulate network latency
          await new Promise((resolve) => setTimeout(resolve, 50));
          return new Response(
            JSON.stringify({
              accessToken: 'new_refreshed_access_token_999',
              refreshToken: 'new_refreshed_refresh_token_888',
              expiresIn: 900,
              user: sampleAuthResponse.user,
              shop: sampleAuthResponse.shop,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      };

      // Fire 5 concurrent refresh attempts simultaneously
      const results = await Promise.all([
        singleFlightRefresh('http://test-server'),
        singleFlightRefresh('http://test-server'),
        singleFlightRefresh('http://test-server'),
        singleFlightRefresh('http://test-server'),
        singleFlightRefresh('http://test-server'),
      ]);

      // Exactly ONE network request was made
      assert.equal(
        refreshNetworkCallCount,
        1,
        'Expected exactly 1 network call for 5 concurrent refresh requests',
      );

      // All 5 callers received identical refreshed session
      for (const res of results) {
        assert.equal(res.accessToken, 'new_refreshed_access_token_999');
        assert.equal(res.refreshToken, 'new_refreshed_refresh_token_888');
      }

      // Memory store and SecureStore were updated with rotated tokens
      assert.equal(useSessionStore.getState().accessToken, 'new_refreshed_access_token_999');
      const stored = await getAuthSession();
      assert.equal(stored.accessToken, 'new_refreshed_access_token_999');
    });

    it('should throw AuthError if no refresh token is available', async () => {
      useSessionStore.getState().clearSession();
      await clearAuthSession();

      await assert.rejects(
        async () => singleFlightRefresh('http://test-server'),
        (err: any) => {
          assert.ok(err instanceof AuthError);
          assert.equal(err.code, 'NO_REFRESH_TOKEN');
          return true;
        },
      );
    });
  });

  // --------------------------------------------------------------------------
  // 4. Uniform Error Messages (Acceptance Criterion 3)
  // --------------------------------------------------------------------------
  describe('Uniform Error Messaging (Acceptance Criterion 3)', () => {
    const originalFetch = globalThis.fetch;

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it('Acceptance Criterion 3: Wrong credentials show the same message either way', async () => {
      globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
        const urlStr = String(input);
        if (urlStr.includes('/auth/login')) {
          // Return 401 Unauthorized for both unknown email and incorrect password (§8.3)
          return new Response(
            JSON.stringify({
              error: {
                code: 'UNAUTHORIZED',
                message: 'Invalid email or password',
              },
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      };

      // Case A: Wrong password
      await assert.rejects(
        async () =>
          login(
            { email: 'existing.merchant@kirana.local', password: 'WrongPassword123' },
            'http://test-server',
          ),
        (err: any) => {
          assert.ok(err instanceof AuthError);
          assert.equal(err.message, 'Invalid email or password');
          assert.equal(err.status, 401);
          return true;
        },
      );

      // Case B: Non-existent email
      await assert.rejects(
        async () =>
          login(
            { email: 'nonexistent.user@kirana.local', password: 'SomePassword123' },
            'http://test-server',
          ),
        (err: any) => {
          assert.ok(err instanceof AuthError);
          assert.equal(err.message, 'Invalid email or password');
          assert.equal(err.status, 401);
          return true;
        },
      );
    });
  });

  // --------------------------------------------------------------------------
  // 5. 401 Never Wipes Local Data (Critical Safety Invariant)
  // --------------------------------------------------------------------------
  describe('Critical Safety Invariant: 401 Never Wipes Local Data (§6.4 / §FE-03)', () => {
    const originalFetch = globalThis.fetch;

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it('should keep all local SQLite tables, products, and outbox rows intact upon 401 failure', async () => {
      const db = await createTestDatabase();

      // Seed local data
      const testProductId = 'prod-safety-401-test';
      await db.products.upsert({
        id: testProductId,
        name: 'Safe Local Soap 100g',
        unit: 'pc',
        price_paise: 4500,
        low_stock_milli: 1000,
      });

      // Enqueue an outbox op
      await db.outbox.enqueue({
        op_id: 'op-safety-401',
        type: 'PRODUCT_CREATE',
        payload: { id: testProductId, name: 'Safe Local Soap 100g' },
      });

      const initialProductCount = await db.products.count();
      const initialOutboxCount = await db.outbox.getPendingCount();
      assert.ok(initialProductCount > 0);
      assert.ok(initialOutboxCount > 0);

      // Set up an active session
      useSessionStore.getState().setSession({
        accessToken: 'expired_access_token',
        refreshToken: 'revoked_family_token',
        user: sampleAuthResponse.user,
        shop: sampleAuthResponse.shop,
      });

      // Simulate a server 401 rejecting the refresh attempt
      globalThis.fetch = async (): Promise<Response> => {
        return new Response(
          JSON.stringify({
            error: {
              code: 'UNAUTHORIZED',
              message: 'Token family revoked due to replay',
            },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      };

      // Refresh fails with AuthError
      await assert.rejects(
        async () => singleFlightRefresh('http://test-server'),
        (err: any) => {
          assert.ok(err instanceof AuthError);
          assert.equal(err.status, 401);
          return true;
        },
      );

      // Verify that local SQLite database is 100% UNTOUCHED!
      const postProductCount = await db.products.count();
      const postOutboxCount = await db.outbox.getPendingCount();

      assert.equal(
        postProductCount,
        initialProductCount,
        'Local products must not be wiped on 401 auth error',
      );
      assert.equal(
        postOutboxCount,
        initialOutboxCount,
        'Pending outbox ops must not be wiped on 401 auth error',
      );

      const retrievedProduct = await db.products.findById(testProductId);
      assert.ok(retrievedProduct !== null);
      assert.equal(retrievedProduct.name, 'Safe Local Soap 100g');
    });
  });

  // --------------------------------------------------------------------------
  // 6. User Logout Flow (§FE-03 / §FE-11)
  // --------------------------------------------------------------------------
  describe('User Logout Flow', () => {
    const originalFetch = globalThis.fetch;

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it('should clear stored tokens and reset session state on logout without clearing SQLite', async () => {
      const db = await createTestDatabase();
      const testProdId = 'prod-logout-preserve';
      await db.products.upsert({
        id: testProdId,
        name: 'Preserved After Logout Salt',
        unit: 'kg',
        price_paise: 2500,
        low_stock_milli: 1000,
      });

      await saveAuthSession(sampleAuthResponse);
      useSessionStore.getState().setSession({
        accessToken: sampleAuthResponse.accessToken,
        refreshToken: sampleAuthResponse.refreshToken,
        user: sampleAuthResponse.user,
        shop: sampleAuthResponse.shop,
      });

      let logoutCalledOnServer = false;
      globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
        if (String(input).includes('/auth/logout')) {
          logoutCalledOnServer = true;
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      };

      await logout('http://test-server');

      assert.equal(logoutCalledOnServer, true);
      assert.equal(useSessionStore.getState().isAuthenticated, false);
      assert.equal(useSessionStore.getState().accessToken, null);
      assert.equal(useSessionStore.getState().user, null);

      const stored = await getAuthSession();
      assert.equal(stored.accessToken, null);

      // Local database remains safe
      const preserved = await db.products.findById(testProdId);
      assert.ok(preserved !== null);
    });
  });
});
