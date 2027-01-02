import { create } from 'zustand';
import type { UserRole, PermissionFlags } from '@kirana/shared';

export interface UserSession {
  id: string;
  shopId: string;
  email?: string | null;
  username?: string | null;
  name?: string | null;
  role: UserRole;
  permissions?: PermissionFlags;
  active?: boolean;
  version?: number;
}

export interface ShopInfo {
  id: string;
  name: string;
  joinCode?: string;
  officeStartTime?: string | null;
  officeEndTime?: string | null;
}

export type SyncChipState = 'ALL_SAVED' | 'WAITING' | 'SYNCING' | 'NEEDS_ATTENTION' | 'OFFLINE';

export interface ConflictNoticeItem {
  opId: string;
  type: string;
  fields: string[];
  at: number;
}

export interface SessionState {
  // Connection and Configuration
  serverUrl: string;
  isOnline: boolean;

  // Authentication Data
  accessToken: string | null;
  refreshToken: string | null;
  user: UserSession | null;
  shop: ShopInfo | null;
  isAuthenticated: boolean;

  // Sync Diagnostics & Status Chip (§FE-15, §FE-16, §FE-17)
  syncStatus: SyncChipState;
  pendingOpsCount: number;
  lastSyncedAt: number | null;
  upgradeRequired: boolean;
  sessionExpired: boolean;
  conflictNotices: ConflictNoticeItem[];

  // Actions
  setServerUrl: (url: string) => void;
  setOnlineStatus: (isOnline: boolean) => void;
  setUpgradeRequired: (required: boolean) => void;
  setSessionExpired: (expired: boolean) => void;
  addConflictNotices: (notices: ConflictNoticeItem[]) => void;
  clearConflictNotices: () => void;
  setSession: (params: {
    accessToken: string;
    refreshToken: string;
    user: UserSession;
    shop: ShopInfo;
  }) => void;
  updateTokens: (accessToken: string, refreshToken?: string) => void;
  updateUser: (userUpdates: Partial<UserSession>) => void;
  setShopJoinCode: (joinCode: string) => void;
  setShopName: (name: string) => void;
  setOfficeHours: (start: string | null, end: string | null) => void;
  setSyncStatus: (status: SyncChipState, pendingOpsCount?: number) => void;
  clearSession: () => void;
}

const DEFAULT_SERVER_URL = process.env.EXPO_PUBLIC_API_URL || 'https://kirana-ledger-test-server.onrender.com';

export const useSessionStore = create<SessionState>((set) => ({
  serverUrl: DEFAULT_SERVER_URL,
  isOnline: true,

  accessToken: null,
  refreshToken: null,
  user: null,
  shop: null,
  isAuthenticated: false,

  syncStatus: 'ALL_SAVED',
  pendingOpsCount: 0,
  lastSyncedAt: null,
  upgradeRequired: false,
  sessionExpired: false,
  conflictNotices: [],

  setServerUrl: (url: string) => set({ serverUrl: url }),

  setUpgradeRequired: (upgradeRequired: boolean) => set({ upgradeRequired }),

  setSessionExpired: (sessionExpired: boolean) => set({ sessionExpired }),

  addConflictNotices: (notices: ConflictNoticeItem[]) =>
    set((state) => ({
      conflictNotices: [...notices, ...state.conflictNotices].slice(0, 20),
    })),

  clearConflictNotices: () => set({ conflictNotices: [] }),

  setOnlineStatus: (isOnline: boolean) =>
    set((state) => ({
      isOnline,
      syncStatus: isOnline ? (state.pendingOpsCount > 0 ? 'WAITING' : 'ALL_SAVED') : 'OFFLINE',
    })),

  setSession: ({ accessToken, refreshToken, user, shop }) =>
    set({
      accessToken,
      refreshToken,
      user,
      shop,
      isAuthenticated: true,
      sessionExpired: false,
    }),

  updateTokens: (accessToken: string, refreshToken?: string) =>
    set((state) => ({
      accessToken,
      refreshToken: refreshToken ?? state.refreshToken,
      sessionExpired: false,
    })),

  updateUser: (userUpdates: Partial<UserSession>) =>
    set((state) => ({
      user: state.user ? { ...state.user, ...userUpdates } : state.user,
    })),

  setShopJoinCode: (joinCode: string) =>
    set((state) => ({
      shop: state.shop ? { ...state.shop, joinCode } : state.shop,
    })),

  setShopName: (name: string) =>
    set((state) => ({
      shop: state.shop ? { ...state.shop, name } : state.shop,
    })),

  setOfficeHours: (start: string | null, end: string | null) =>
    set((state) => ({
      shop: state.shop
        ? { ...state.shop, officeStartTime: start, officeEndTime: end }
        : state.shop,
    })),

  setSyncStatus: (status: SyncChipState, pendingOpsCount?: number) =>
    set((state) => ({
      syncStatus: status,
      pendingOpsCount: pendingOpsCount !== undefined ? pendingOpsCount : state.pendingOpsCount,
      lastSyncedAt: status === 'ALL_SAVED' ? Date.now() : state.lastSyncedAt,
    })),

  clearSession: () =>
    set({
      accessToken: null,
      refreshToken: null,
      user: null,
      shop: null,
      isAuthenticated: false,
      sessionExpired: false,
      syncStatus: 'ALL_SAVED',
      pendingOpsCount: 0,
    }),
}));
