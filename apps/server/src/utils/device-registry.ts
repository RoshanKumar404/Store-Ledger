import type { PoolClient } from 'pg';
import { ForbiddenError, ValidationError } from '../errors/app-error.js';

/**
 * Registers a device for a shop under the shop row lock and returns its deviceCode (D1..D99).
 * Idempotent for the same (shopId, deviceId). Never reissues a retired device's code (§BE-36).
 */
export async function registerOrGetDeviceCode(
  client: PoolClient,
  shopId: string,
  deviceId: string | null | undefined,
  userId?: string | null,
): Promise<string | null> {
  if (!deviceId || !deviceId.trim()) {
    return null;
  }
  const normalizedDeviceId = deviceId.trim();

  // Lock shop row to serialize device numbering (§2.3)
  const shopRes = await client.query<{ last_device_no: number }>(
    'SELECT last_device_no FROM shop WHERE id = $1 FOR UPDATE',
    [shopId],
  );
  if (shopRes.rows.length === 0) {
    return null;
  }

  const existingRes = await client.query<{ device_code: string; retired: boolean }>(
    'SELECT device_code, retired FROM device WHERE shop_id = $1 AND device_id = $2',
    [shopId, normalizedDeviceId],
  );

  if (existingRes.rows.length > 0) {
    const existing = existingRes.rows[0]!;
    if (existing.retired) {
      throw new ForbiddenError('This device has been retired by the store owner.');
    }
    if (userId) {
      await client.query(
        'UPDATE device SET user_id = COALESCE(user_id, $1) WHERE shop_id = $2 AND device_id = $3',
        [userId, shopId, normalizedDeviceId],
      );
    }
    return existing.device_code;
  }

  const nextNo = (shopRes.rows[0]!.last_device_no ?? 0) + 1;
  if (nextNo > 99) {
    throw new ValidationError('Maximum limit of 99 registered devices per shop reached.');
  }

  const deviceCode = `D${nextNo}`;
  await client.query('UPDATE shop SET last_device_no = $1 WHERE id = $2', [nextNo, shopId]);
  await client.query(
    `INSERT INTO device (shop_id, device_id, device_code, user_id, retired, created_at)
     VALUES ($1, $2, $3, $4, FALSE, now())`,
    [shopId, normalizedDeviceId, deviceCode, userId ?? null],
  );

  return deviceCode;
}
