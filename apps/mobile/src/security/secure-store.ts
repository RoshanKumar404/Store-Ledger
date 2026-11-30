import type { AuthResponse } from '@kirana/shared';
import type { UserSession, ShopInfo } from '../store/session.store';

export const SECURE_KEYS = {
  ACCESS_TOKEN: 'kirana_access_token',
  REFRESH_TOKEN: 'kirana_refresh_token',
  USER_SESSION: 'kirana_user_session',
  SHOP_INFO: 'kirana_shop_info',
} as const;

// In-memory mock storage fallback for headless test runners (tsx / node)
// where native ExpoSecureStore JNI bridge is not available.
const inMemoryFallbackStore = new Map<string, string>();

let cachedSecureStore: any = null;
let hasCheckedSecureStore = false;

/**
 * Dynamically resolves native ExpoSecureStore module if available in runtime.
 * Avoids breaking in Node.js / headless test runners where native bridge is absent.
 */
async function getNativeSecureStore(): Promise<any> {
  if (hasCheckedSecureStore) {
    return cachedSecureStore;
  }
  hasCheckedSecureStore = true;

  // Never attempt native bridge in test runner or headless environments
  if (process.env.NODE_ENV === 'test') {
    return null;
  }

  try {
    const mod = await import('expo-secure-store');
    if (typeof mod.isAvailableAsync === 'function' && (await mod.isAvailableAsync())) {
      cachedSecureStore = mod;
      return mod;
    }
  } catch {
    cachedSecureStore = null;
  }
  return cachedSecureStore;
}

/**
 * Low-level SecureStore setter with in-memory fallback.
 */
export async function setSecureItem(key: string, value: string): Promise<void> {
  const nativeStore = await getNativeSecureStore();
  if (nativeStore) {
    await nativeStore.setItemAsync(key, value, {
      keychainAccessible: nativeStore.AFTER_FIRST_UNLOCK,
    });
  } else {
    inMemoryFallbackStore.set(key, value);
  }
}

/**
 * Low-level SecureStore getter with in-memory fallback.
 */
export async function getSecureItem(key: string): Promise<string | null> {
  const nativeStore = await getNativeSecureStore();
  if (nativeStore) {
    return await nativeStore.getItemAsync(key);
  }
  return inMemoryFallbackStore.get(key) ?? null;
}

/**
 * Low-level SecureStore deleter with in-memory fallback.
 */
export async function deleteSecureItem(key: string): Promise<void> {
  const nativeStore = await getNativeSecureStore();
  if (nativeStore) {
    await nativeStore.deleteItemAsync(key);
  } else {
    inMemoryFallbackStore.delete(key);
  }
}

export interface StoredSession {
  accessToken: string | null;
  refreshToken: string | null;
  user: UserSession | null;
  shop: ShopInfo | null;
}

/**
 * Persists full authenticated session credentials into Android Keystore / iOS Keychain.
 */
export async function saveAuthSession(session: AuthResponse): Promise<void> {
  await Promise.all([
    setSecureItem(SECURE_KEYS.ACCESS_TOKEN, session.accessToken),
    setSecureItem(SECURE_KEYS.REFRESH_TOKEN, session.refreshToken),
    setSecureItem(SECURE_KEYS.USER_SESSION, JSON.stringify(session.user)),
    setSecureItem(SECURE_KEYS.SHOP_INFO, JSON.stringify(session.shop)),
  ]);
}

/**
 * Updates access token and optional rotated refresh token.
 */
export async function saveTokens(accessToken: string, refreshToken?: string): Promise<void> {
  const tasks: Promise<void>[] = [setSecureItem(SECURE_KEYS.ACCESS_TOKEN, accessToken)];
  if (refreshToken) {
    tasks.push(setSecureItem(SECURE_KEYS.REFRESH_TOKEN, refreshToken));
  }
  await Promise.all(tasks);
}

/**
 * Restores stored authentication tokens and user/shop descriptors.
 * Operates offline without any network dependency.
 */
export async function getAuthSession(): Promise<StoredSession> {
  const [accessToken, refreshToken, userStr, shopStr] = await Promise.all([
    getSecureItem(SECURE_KEYS.ACCESS_TOKEN),
    getSecureItem(SECURE_KEYS.REFRESH_TOKEN),
    getSecureItem(SECURE_KEYS.USER_SESSION),
    getSecureItem(SECURE_KEYS.SHOP_INFO),
  ]);

  let user: UserSession | null = null;
  let shop: ShopInfo | null = null;

  if (userStr) {
    try {
      user = JSON.parse(userStr) as UserSession;
    } catch {
      user = null;
    }
  }

  if (shopStr) {
    try {
      shop = JSON.parse(shopStr) as ShopInfo;
    } catch {
      shop = null;
    }
  }

  return {
    accessToken,
    refreshToken,
    user,
    shop,
  };
}

/**
 * Clears auth credentials from device secure storage.
 * Note: Never affects local SQLite tables or outbox.
 */
export async function clearAuthSession(): Promise<void> {
  await Promise.all([
    deleteSecureItem(SECURE_KEYS.ACCESS_TOKEN),
    deleteSecureItem(SECURE_KEYS.REFRESH_TOKEN),
    deleteSecureItem(SECURE_KEYS.USER_SESSION),
    deleteSecureItem(SECURE_KEYS.SHOP_INFO),
  ]);
}

/**
 * Helper strictly for unit tests to clear the in-memory fallback state.
 */
export function _resetInMemoryStoreForTest(): void {
  inMemoryFallbackStore.clear();
}
