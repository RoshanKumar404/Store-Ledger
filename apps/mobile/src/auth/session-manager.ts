import { useSessionStore } from '../store/session.store';
import { getAuthSession, StoredSession } from '../security/secure-store';

export interface RestoreResult {
  restored: boolean;
  session: StoredSession;
}

/**
 * Restores user session from Keystore/SecureStore on application launch.
 *
 * CRITICAL SPEC REQUIREMENT (§FE-03 / Acceptance Criteria):
 * "Session restore on launch that works offline. The app opens in airplane
 * mode when already logged in."
 *
 * This function reads directly from hardware-backed secure storage and never
 * makes a blocking network call or forces an offline user to re-authenticate.
 */
export async function restoreSession(): Promise<RestoreResult> {
  try {
    const session = await getAuthSession();

    if (session.refreshToken && session.user && session.shop) {
      // Hydrate Zustand session store even if accessToken is expired/missing;
      // singleFlightRefresh regenerates tokens in background without logging out.
      useSessionStore.getState().setSession({
        accessToken: session.accessToken ?? '',
        refreshToken: session.refreshToken,
        user: session.user,
        shop: session.shop,
      });

      return {
        restored: true,
        session,
      };
    }

    return {
      restored: false,
      session,
    };
  } catch (error) {
    // In the unlikely event of secure storage corruption, do not crash app launch
    return {
      restored: false,
      session: {
        accessToken: null,
        refreshToken: null,
        user: null,
        shop: null,
      },
    };
  }
}
