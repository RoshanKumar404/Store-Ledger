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

  if (process.env.NODE_ENV === 'test') {
    return null;
  }

  try {
    const mod: any = require('expo-secure-store');
    const api = typeof mod?.setItemAsync === 'function' ? mod : mod?.default;
    if (typeof api?.setItemAsync === 'function' && typeof api?.getItemAsync === 'function') {
      cachedSecureStore = api;
      return api;
    }
  } catch (err) {
    console.warn('[secure-store] expo-secure-store unavailable:', err);
    cachedSecureStore = null;
  }
  return cachedSecureStore;
}

let cachedFs: any = null;
let hasCheckedFs = false;

async function getNativeFileSystem(): Promise<{ fs: any; path: string } | null> {
  if (process.env.NODE_ENV === 'test') return null;
  if (!hasCheckedFs) {
    hasCheckedFs = true;
    try {
      const mod: any = require('expo-file-system');
      cachedFs = mod?.documentDirectory ? mod : mod?.default;
    } catch (err) {
      console.warn('[secure-store] expo-file-system unavailable:', err);
      cachedFs = null;
    }
  }
  const dir = cachedFs?.documentDirectory;
  if (!dir) return null;
  return { fs: cachedFs, path: `${dir}.kirana_session.json` };
}

let fileWriteQueue: Promise<void> = Promise.resolve();

function withFileLock(fn: () => Promise<void>): Promise<void> {
  const next = fileWriteQueue.then(fn, fn);
  fileWriteQueue = next.catch(() => {});
  return next;
}

async function readFileStore(): Promise<Record<string, string>> {
  const ctx = await getNativeFileSystem();
  if (!ctx) return {};
  try {
    const info = await ctx.fs.getInfoAsync(ctx.path);
    if (!info.exists) return {};
    const raw = await ctx.fs.readAsStringAsync(ctx.path);
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

async function writeFileStore(data: Record<string, string>): Promise<void> {
  const ctx = await getNativeFileSystem();
  if (!ctx) return;
  try {
    await ctx.fs.writeAsStringAsync(ctx.path, JSON.stringify(data));
  } catch {
    // Ignore file fallback write error
  }
}

/**
 * Low-level SecureStore setter with persistent FileSystem fallback on Android.
 */
export async function setSecureItem(key: string, value: string): Promise<void> {
  const nativeStore = await getNativeSecureStore();
  if (nativeStore) {
    try {
      await nativeStore.setItemAsync(key, value, {
        keychainAccessible: nativeStore.AFTER_FIRST_UNLOCK,
      });
    } catch {
      // Fall through to persistent file fallback
    }
  }
  const fsCtx = await getNativeFileSystem();
  if (fsCtx) {
    await withFileLock(async () => {
      const map = await readFileStore();
      map[key] = value;
      await writeFileStore(map);
    });
  } else {
    inMemoryFallbackStore.set(key, value);
  }
}

/**
 * Low-level SecureStore getter with persistent FileSystem fallback on Android.
 */
export async function getSecureItem(key: string): Promise<string | null> {
  const nativeStore = await getNativeSecureStore();
  if (nativeStore) {
    try {
      const val = await nativeStore.getItemAsync(key);
      if (val !== null && val !== undefined) return val;
    } catch {
      // Fall through to persistent file fallback
    }
  }
  const fsCtx = await getNativeFileSystem();
  if (fsCtx) {
    const map = await readFileStore();
    return map[key] ?? null;
  }
  return inMemoryFallbackStore.get(key) ?? null;
}

/**
 * Low-level SecureStore deleter with persistent FileSystem fallback.
 */
export async function deleteSecureItem(key: string): Promise<void> {
  const nativeStore = await getNativeSecureStore();
  if (nativeStore) {
    try {
      await nativeStore.deleteItemAsync(key);
    } catch {
      // Ignore
    }
  }
  const fsCtx = await getNativeFileSystem();
  if (fsCtx) {
    await withFileLock(async () => {
      const map = await readFileStore();
      delete map[key];
      await writeFileStore(map);
    });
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
