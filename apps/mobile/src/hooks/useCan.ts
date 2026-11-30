import { can, type UserAction } from '@kirana/shared';
import { useSessionStore } from '../store/session.store';

/**
 * Universal Capability Hook (§2.4, §FE-26)
 *
 * Screens and components MUST NEVER compare raw role strings (`role === 'OWNER'`).
 * They must always call `useCan(action)` to evaluate capabilities dynamically.
 *
 * Automatically re-renders screens when user permissions change.
 */
export function useCan(action: UserAction): boolean {
  const user = useSessionStore((state) => state.user);
  if (!user || user.active === false) {
    return false;
  }

  return can(
    {
      id: user.id,
      shopId: user.shopId,
      role: user.role,
      permissions: user.permissions,
      active: user.active,
    },
    action,
  );
}
