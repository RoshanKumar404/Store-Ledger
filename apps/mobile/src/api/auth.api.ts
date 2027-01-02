import {
  PROTOCOL_VERSION,
  LoginRequest,
  RegisterRequest,
  JoinShopRequest,
  AuthResponse,
  AuthResponseSchema,
  StaffOverviewResponse,
  StaffOverviewResponseSchema,
} from '@kirana/shared';
import { useSessionStore } from '../store/session.store';
import {
  saveAuthSession,
  saveTokens,
  clearAuthSession,
  getAuthSession,
} from '../security/secure-store';
import * as SecureStore from 'expo-secure-store';
import { getDatabase, resetDatabaseInstance } from '../db';
import { resetSyncEngine } from '../services/sync.service';

const DEVICE_ID_KEY = 'kirana_stable_device_id';

async function getStableDeviceId(explicit?: string): Promise<string> {
  if (explicit) return explicit;
  try {
    const existing = await SecureStore.getItemAsync(DEVICE_ID_KEY);
    if (existing) return existing;
    const created = 'dev_' + Math.random().toString(36).substring(2, 12) + Date.now().toString(36);
    await SecureStore.setItemAsync(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return 'dev_' + Math.random().toString(36).substring(2, 12);
  }
}

async function persistDeviceCode(deviceCode?: string | null): Promise<void> {
  if (!deviceCode) return;
  try {
    const db = await getDatabase();
    await db.syncState.setDeviceCode(deviceCode);
  } catch {
    // Ignore if DB is not ready
  }
}

/**
 * Single-flight token refresh promise.
 * Concurrent API requests that encounter a 401 token expiration share
 * this exact promise, preventing duplicate refresh attempts and avoiding
 * replay attack detection outside the 10-second server grace window.
 */
let activeRefreshPromise: Promise<AuthResponse> | null = null;

export class AuthError extends Error {
  code?: string;
  status?: number;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Resolves current server base URL from store or parameter.
 */
export function resolveServerUrl(override?: string): string {
  if (override) return override.replace(/\/+$/, '');
  const url = useSessionStore.getState().serverUrl;
  return url ? url.replace(/\/+$/, '') : 'https://kirana-ledger-test-server.onrender.com';
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs = 20000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Standard headers required for all Kirana Ledger API requests.
 */
function buildHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-Protocol-Version': String(PROTOCOL_VERSION),
    ...extra,
  };
}

export function formatHumanErrorMessage(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const msgs = parsed
          .map((item) => (typeof item?.message === 'string' ? item.message : null))
          .filter(Boolean);
        if (msgs.length > 0) return msgs.join(', ');
      } else if (typeof parsed?.error?.message === 'string') {
        return parsed.error.message;
      } else if (typeof parsed?.message === 'string') {
        return parsed.message;
      }
    } catch {
      // Not valid JSON
    }
    return fallback;
  }
  return trimmed;
}

/**
 * Parses JSON error body conforming to `{ error: { code, message } }` without leaking raw JSON.
 */
async function parseErrorResponse(res: Response, fallbackMessage: string): Promise<AuthError> {
  try {
    const data = await res.json();
    if (data?.error?.message) {
      return new AuthError(
        formatHumanErrorMessage(data.error.message, fallbackMessage),
        res.status,
        data.error.code,
      );
    }
    if (data?.message) {
      return new AuthError(formatHumanErrorMessage(data.message, fallbackMessage), res.status);
    }
  } catch {
    // Non-JSON or empty response body
  }
  return new AuthError(fallbackMessage, res.status);
}

/**
 * Performs user registration (§BE-04 / §FE-03).
 * On success, persists credentials in SecureStore and updates Zustand store.
 */
export async function register(
  data: RegisterRequest,
  serverUrlOverride?: string,
): Promise<AuthResponse> {
  const baseUrl = resolveServerUrl(serverUrlOverride);
  let response: Response;

  try {
    response = await fetchWithTimeout(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify(data),
    });
  } catch (err: any) {
    console.warn('[auth.api] register network error:', err?.message || err, 'URL:', baseUrl);
    if (err?.name === 'AbortError') {
      throw new AuthError(
        'Server is waking up or timed out. Please try again in a few seconds.',
        0,
        'TIMEOUT_ERROR',
      );
    }
    throw new AuthError(
      `Unable to connect to server (${baseUrl}). Please check your internet connection or server settings.`,
      0,
      'NETWORK_ERROR',
    );
  }

  if (!response.ok) {
    throw await parseErrorResponse(response, 'Registration failed. Please try again.');
  }

  const rawJson = await response.json();
  const parsed = AuthResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new AuthError('Server returned an unexpected response format', 500, 'SCHEMA_ERROR');
  }

  const session = parsed.data;
  await saveAuthSession(session);
  resetSyncEngine();
  await resetDatabaseInstance();
  useSessionStore.getState().setSession({
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    user: session.user,
    shop: session.shop,
  });
  await persistDeviceCode(session.deviceCode);

  return session;
}

/**
 * Performs user login (§BE-04 / §FE-03).
 * Ensures uniform error message for incorrect credentials or missing accounts.
 */
export async function login(
  credentials: LoginRequest,
  serverUrlOverride?: string,
): Promise<AuthResponse> {
  const baseUrl = resolveServerUrl(serverUrlOverride);
  let response: Response;

  try {
    response = await fetchWithTimeout(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify(credentials),
    });
  } catch (err: any) {
    console.warn('[auth.api] login network error:', err?.message || err, 'URL:', baseUrl);
    if (err?.name === 'AbortError') {
      throw new AuthError(
        'Server is waking up or timed out. Please try again in a few seconds.',
        0,
        'TIMEOUT_ERROR',
      );
    }
    throw new AuthError(
      `Unable to connect to server (${baseUrl}). Please check your internet connection or server settings.`,
      0,
      'NETWORK_ERROR',
    );
  }

  if (!response.ok) {
    if (response.status === 401) {
      // Uniform timing and error message for all credential mismatches (§8.3)
      throw new AuthError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
    }
    throw await parseErrorResponse(response, 'Login failed. Please try again.');
  }

  const rawJson = await response.json();
  const parsed = AuthResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new AuthError('Server returned an unexpected response format', 500, 'SCHEMA_ERROR');
  }

  const session = parsed.data;
  await saveAuthSession(session);
  resetSyncEngine();
  await resetDatabaseInstance();
  useSessionStore.getState().setSession({
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    user: session.user,
    shop: session.shop,
  });
  await persistDeviceCode(session.deviceCode);

  return session;
}

/**
 * Single-flight token refresh (§BE-05 / §FE-03 / Spec v2 #3).
 * Collapses concurrent refresh requests into one single network execution.
 *
 * CRITICAL SAFETY RULE:
 * If the refresh fails or receives 401, this function throws an error, but
 * NEVER wipes local SQLite database state or the outbox table.
 */
export async function singleFlightRefresh(serverUrlOverride?: string): Promise<AuthResponse> {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  activeRefreshPromise = (async () => {
    try {
      // 1. Obtain current refresh token from memory or secure storage
      let refreshToken = useSessionStore.getState().refreshToken;
      if (!refreshToken) {
        const stored = await getAuthSession();
        refreshToken = stored.refreshToken;
      }

      if (!refreshToken) {
        throw new AuthError('No refresh token available', 401, 'NO_REFRESH_TOKEN');
      }

      const baseUrl = resolveServerUrl(serverUrlOverride);
      let response: Response;

      try {
        response = await fetch(`${baseUrl}/auth/refresh`, {
          method: 'POST',
          headers: buildHeaders(),
          body: JSON.stringify({ refreshToken }),
        });
      } catch (err: any) {
        throw new AuthError(
          'Network error during session refresh. Retaining offline session.',
          0,
          'NETWORK_ERROR',
        );
      }

      if (!response.ok) {
        if (response.status === 401) {
          throw new AuthError(
            'Session expired. Please log in again to sync cloud changes.',
            401,
            'SESSION_EXPIRED',
          );
        }
        throw await parseErrorResponse(response, 'Token refresh failed');
      }

      const rawJson = await response.json();
      const parsed = AuthResponseSchema.safeParse(rawJson);
      if (!parsed.success) {
        throw new AuthError('Unexpected refresh response format', 500, 'SCHEMA_ERROR');
      }

      const session = parsed.data;

      // 2. Persist updated rotated tokens into Keystore
      await saveTokens(session.accessToken, session.refreshToken);
      useSessionStore.getState().updateTokens(session.accessToken, session.refreshToken);

      return session;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

/**
 * Employee onboarding using Owner's Shop Join Code.
 */
export async function joinShop(
  data: JoinShopRequest,
  serverUrlOverride?: string,
): Promise<AuthResponse> {
  const baseUrl = resolveServerUrl(serverUrlOverride);
  let response: Response;

  try {
    response = await fetch(`${baseUrl}/auth/join-shop`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify(data),
    });
  } catch (err: any) {
    console.warn('[auth.api] joinShop network error:', err?.message || err, 'URL:', baseUrl);
    throw new AuthError(
      `Unable to connect to server (${baseUrl}). Please check your internet connection or server settings.`,
      0,
      'NETWORK_ERROR',
    );
  }

  if (!response.ok) {
    throw await parseErrorResponse(response, 'Could not join shop. Check the owner shop code.');
  }

  const rawJson = await response.json();
  const parsed = AuthResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new AuthError('Unexpected server response format', 500, 'SCHEMA_ERROR');
  }

  const session = parsed.data;
  await saveAuthSession(session);
  resetSyncEngine();
  await resetDatabaseInstance();
  useSessionStore.getState().setSession({
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    user: session.user,
    shop: session.shop,
  });

  return session;
}

/**
 * Fetches owner's current shop join code and active staff list.
 */
export async function fetchStaffOverview(): Promise<StaffOverviewResponse> {
  const baseUrl = resolveServerUrl();
  const token = useSessionStore.getState().accessToken;
  if (!token) {
    throw new AuthError('Not authenticated', 401, 'UNAUTHORIZED');
  }

  const response = await fetch(`${baseUrl}/auth/staff`, {
    method: 'GET',
    headers: buildHeaders({ Authorization: `Bearer ${token}` }),
  });

  if (!response.ok) {
    throw await parseErrorResponse(response, 'Failed to load staff details');
  }

  const rawJson = await response.json();
  const parsed = StaffOverviewResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new AuthError('Unexpected staff response format', 500, 'SCHEMA_ERROR');
  }

  useSessionStore.getState().setShopJoinCode(parsed.data.joinCode);
  return parsed.data;
}

/**
 * Rotates the owner's shop invite code.
 */
export async function rotateShopCode(): Promise<string> {
  const baseUrl = resolveServerUrl();
  const token = useSessionStore.getState().accessToken;
  if (!token) {
    throw new AuthError('Not authenticated', 401, 'UNAUTHORIZED');
  }

  const response = await fetch(`${baseUrl}/auth/rotate-code`, {
    method: 'POST',
    headers: buildHeaders({ Authorization: `Bearer ${token}` }),
    body: JSON.stringify({}),
  });

  if (!response.ok) {
    throw await parseErrorResponse(response, 'Failed to rotate shop code');
  }

  const data = (await response.json()) as { joinCode: string };
  useSessionStore.getState().setShopJoinCode(data.joinCode);
  return data.joinCode;
}

/**
 * Performs graceful user logout (§BE-05 / §FE-03 / §FE-11).
 * Revokes refresh token family on server if reachable, and clears tokens
 * from device Keystore and Zustand store.
 *
 * CRITICAL SAFETY RULE:
 * Never deletes or wipes local SQLite database tables or unsynced ops.
 */
export async function logout(serverUrlOverride?: string): Promise<void> {
  const refreshToken = useSessionStore.getState().refreshToken;
  const baseUrl = resolveServerUrl(serverUrlOverride);

  if (refreshToken) {
    try {
      await fetch(`${baseUrl}/auth/logout`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // If network fails during logout, still proceed to clear local session tokens
    }
  }

  // Clear SecureStore credentials and memory session state
  await clearAuthSession();
  resetSyncEngine();
  await resetDatabaseInstance();
  useSessionStore.getState().clearSession();
}

/**
 * Authenticated fetch helper: automatically injects bearer token and
 * triggers singleFlightRefresh if a 401 response is encountered.
 */
export async function authenticatedFetch(
  url: string,
  options: RequestInit = {},
  serverUrlOverride?: string,
): Promise<Response> {
  let token = useSessionStore.getState().accessToken;

  const headers = new Headers(options.headers || {});
  headers.set('X-Protocol-Version', String(PROTOCOL_VERSION));
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(url, { ...options, headers });
  } catch (err: any) {
    throw new AuthError('Network error', 0, 'NETWORK_ERROR');
  }

  // If 401 Unauthorized, attempt single-flight refresh and retry once
  if (response.status === 401) {
    try {
      const refreshedSession = await singleFlightRefresh(serverUrlOverride);
      headers.set('Authorization', `Bearer ${refreshedSession.accessToken}`);
      response = await fetch(url, { ...options, headers });
    } catch (refreshErr) {
      // Refresh failed; flag sessionExpired on 401/SESSION_EXPIRED without modifying local database
      if (
        refreshErr instanceof AuthError &&
        (refreshErr.code === 'SESSION_EXPIRED' || refreshErr.code === 'NO_REFRESH_TOKEN')
      ) {
        useSessionStore.getState().setSessionExpired(true);
      }
      return response;
    }
  }

  if (response.status === 426) {
    useSessionStore.getState().setUpgradeRequired(true);
  }

  return response;
}

/**
 * Deletes user account and associated shop data (§BE-06 / §FE-11).
 * Requires owner role and password confirmation.
 */
export async function deleteAccount(
  password: string,
  serverUrlOverride?: string,
): Promise<void> {
  const baseUrl = resolveServerUrl(serverUrlOverride);
  const response = await authenticatedFetch(
    `${baseUrl}/account`,
    {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password }),
    },
    serverUrlOverride,
  );

  if (!response.ok) {
    throw await parseErrorResponse(
      response,
      'Account deletion failed. Please check your password.',
    );
  }
}

/**
 * Staff join with one-time invite code and 6-digit PIN (§BE-23, §FE-33).
 */
export async function joinStaff(params: {
  code: string;
  name: string;
  pin: string;
  deviceId?: string;
  serverUrlOverride?: string;
}): Promise<AuthResponse> {
  const baseUrl = resolveServerUrl(params.serverUrlOverride);
  const deviceId = await getStableDeviceId(params.deviceId);

  const res = await fetch(`${baseUrl}/auth/join`, {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify({
      code: params.code.trim().toUpperCase(),
      name: params.name.trim(),
      pin: params.pin.trim(),
      deviceId,
    }),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to join with invite code.');
  }

  const rawJson = await res.json();
  const parsedRes = AuthResponseSchema.safeParse(rawJson);
  if (!parsedRes.success) {
    throw new AuthError('Unable to complete join. Please try again.', 500, 'SCHEMA_ERROR');
  }
  const parsed = parsedRes.data;
  await saveAuthSession(parsed);
  resetSyncEngine();
  await resetDatabaseInstance();
  useSessionStore.getState().setSession({
    accessToken: parsed.accessToken,
    refreshToken: parsed.refreshToken,
    user: parsed.user,
    shop: parsed.shop,
  });
  await persistDeviceCode(parsed.deviceCode);
  return parsed;
}

/**
 * Staff login with username and 6-digit PIN (§BE-24).
 */
export async function staffLogin(params: {
  username: string;
  pin: string;
  deviceId?: string;
  serverUrlOverride?: string;
}): Promise<AuthResponse> {
  const baseUrl = resolveServerUrl(params.serverUrlOverride);
  const deviceId = await getStableDeviceId(params.deviceId);

  const res = await fetch(`${baseUrl}/auth/staff-login`, {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify({
      username: params.username.trim().toLowerCase(),
      pin: params.pin.trim(),
      deviceId,
    }),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Invalid username or PIN.');
  }

  const rawJson = await res.json();
  const parsedStaffRes = AuthResponseSchema.safeParse(rawJson);
  if (!parsedStaffRes.success) {
    throw new AuthError('Unable to sign in with Staff PIN. Please try again.', 500, 'SCHEMA_ERROR');
  }
  const parsed = parsedStaffRes.data;
  await saveAuthSession(parsed);
  resetSyncEngine();
  await resetDatabaseInstance();
  useSessionStore.getState().setSession({
    accessToken: parsed.accessToken,
    refreshToken: parsed.refreshToken,
    user: parsed.user,
    shop: parsed.shop,
  });
  await persistDeviceCode(parsed.deviceCode);
  return parsed;
}

/**
 * Creates single-use 8-character Crockford base32 staff invite code (§BE-23).
 */
export async function createStaffInvite(params: {
  role: 'SALESMAN' | 'STOREMAN';
  permissions?: Record<string, unknown>;
}): Promise<{ code: string; expiresAt: string; role: string }> {
  const baseUrl = resolveServerUrl();
  const res = await authenticatedFetch(`${baseUrl}/staff/invites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to generate staff invite code.');
  }
  return await res.json();
}

/**
 * Lists staff for owner (§BE-25).
 */
export async function listStaff(): Promise<any[]> {
  const baseUrl = resolveServerUrl();
  const res = await authenticatedFetch(`${baseUrl}/staff`, {
    method: 'GET',
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to load staff list.');
  }
  const json = await res.json();
  return json.staff || [];
}

/**
 * Modifies staff permissions or role (§BE-25).
 */
export async function patchStaff(
  id: string,
  patchData: { role?: string; permissions?: Record<string, unknown>; name?: string },
): Promise<void> {
  const baseUrl = resolveServerUrl();
  const res = await authenticatedFetch(`${baseUrl}/staff/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patchData),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to modify staff member.');
  }
}

/**
 * Deactivates staff user (§BE-25).
 */
export async function deactivateStaff(id: string): Promise<void> {
  const baseUrl = resolveServerUrl();
  const res = await authenticatedFetch(`${baseUrl}/staff/${id}/deactivate`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to deactivate staff member.');
  }
}

/**
 * Reactivates staff user (§BE-25).
 */
export async function reactivateStaff(id: string): Promise<void> {
  const baseUrl = resolveServerUrl();
  const res = await authenticatedFetch(`${baseUrl}/staff/${id}/reactivate`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to reactivate staff member.');
  }
}

/**
 * Resets staff PIN, returning temporary PIN (§BE-25).
 */
export async function resetStaffPin(id: string): Promise<{ tempPin: string }> {
  const baseUrl = resolveServerUrl();
  const res = await authenticatedFetch(`${baseUrl}/staff/${id}/reset-pin`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to reset staff PIN.');
  }
  return await res.json();
}

/**
 * Permanently deletes a staff member.
 */
export async function deleteStaff(id: string): Promise<void> {
  const baseUrl = resolveServerUrl();
  const res = await authenticatedFetch(`${baseUrl}/staff/${id}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to delete staff member.');
  }
}

/**
 * Fetches owner audit log (§BE-33, §FE-37).
 */
export async function getAuditLog(
  cursor?: string | number,
): Promise<{ entries: any[]; nextCursor?: string | number; hasMore: boolean }> {
  const baseUrl = resolveServerUrl();
  const url = cursor ? `${baseUrl}/audit?cursor=${cursor}` : `${baseUrl}/audit`;
  const res = await authenticatedFetch(url, { method: 'GET' });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to load audit log.');
  }
  const data = await res.json();
  const entries = data.entries ?? data.logs ?? [];
  return {
    entries,
    nextCursor: data.nextCursor,
    hasMore: Boolean(data.hasMore),
  };
}

/**
 * Allows an authenticated staff member to change their 6-digit login PIN.
 */
export async function changeStaffPin(params: {
  currentPin: string;
  newPin: string;
}): Promise<void> {
  const baseUrl = resolveServerUrl();
  const res = await authenticatedFetch(`${baseUrl}/auth/change-pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res, 'Failed to change PIN.');
  }
}
