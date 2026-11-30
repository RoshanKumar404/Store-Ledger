import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { UnauthorizedError } from '../errors/app-error.js';

export interface RefreshTokenRecord {
  id: string;
  user_id: string;
  family_id: string;
  token_hash: string;
  device_id: string | null;
  used_at: Date | null;
  expires_at: Date;
}

export const REFRESH_TOKEN_VALIDITY_MS = 10 * 365 * 24 * 60 * 60 * 1000; // Persistent until explicit logout (10 years)
export const REFRESH_GRACE_WINDOW_MS = 10 * 1000; // 10 seconds grace window (§BE-05, §7)

/**
 * Generates a cryptographically secure 256-bit random refresh token (§BE-05)
 */
export function generateRawRefreshToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Computes SHA-256 hash for secure storage at rest (§BE-05, §8.4)
 */
export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Creates and stores a new refresh token family for a user (§BE-04)
 */
export async function createRefreshToken(
  client: PoolClient,
  userId: string,
  familyId?: string,
  deviceId?: string,
): Promise<{ rawToken: string; familyId: string; tokenId: string; expiresAt: Date }> {
  const rawToken = generateRawRefreshToken();
  const tokenHash = hashRefreshToken(rawToken);
  const tokenId = crypto.randomUUID();
  const activeFamilyId = familyId || crypto.randomUUID();
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_VALIDITY_MS);

  await client.query(
    `INSERT INTO refresh_token (id, user_id, family_id, token_hash, device_id, used_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
    [tokenId, userId, activeFamilyId, tokenHash, deviceId ?? null, expiresAt],
  );

  return {
    rawToken,
    familyId: activeFamilyId,
    tokenId,
    expiresAt,
  };
}

/**
 * Rotates a refresh token with 10-second grace window and family reuse revocation (§BE-05, §BE-24)
 */
export async function rotateRefreshToken(
  client: PoolClient,
  rawToken: string,
  deviceId?: string,
): Promise<{ rawToken: string; userId: string; familyId: string }> {
  const tokenHash = hashRefreshToken(rawToken);

  // 1. Locate token by hash
  const res = await client.query<RefreshTokenRecord>(
    `SELECT id, user_id, family_id, token_hash, device_id, used_at, expires_at
     FROM refresh_token
     WHERE token_hash = $1
     FOR UPDATE`,
    [tokenHash],
  );

  if (res.rows.length === 0) {
    throw new UnauthorizedError('Invalid or expired refresh token');
  }

  const tokenRecord = res.rows[0];
  if (!tokenRecord) {
    throw new UnauthorizedError('Invalid or expired refresh token');
  }

  // Device binding check (§7, §BE-24):
  if (tokenRecord.device_id && deviceId && tokenRecord.device_id !== deviceId) {
    throw new UnauthorizedError('Device mismatch on refresh token');
  }

  // 2. Check expiration
  if (new Date(tokenRecord.expires_at).getTime() < Date.now()) {
    // Purge expired token
    await client.query('DELETE FROM refresh_token WHERE id = $1', [tokenRecord.id]);
    throw new UnauthorizedError('Refresh token has expired');
  }

  // 3. Handle First-Time Use: Normal rotation
  if (!tokenRecord.used_at) {
    // Mark token as used
    await client.query('UPDATE refresh_token SET used_at = now() WHERE id = $1', [tokenRecord.id]);

    // Issue new token in same family with same device_id
    const newToken = await createRefreshToken(
      client,
      tokenRecord.user_id,
      tokenRecord.family_id,
      tokenRecord.device_id ?? deviceId,
    );

    return {
      rawToken: newToken.rawToken,
      userId: tokenRecord.user_id,
      familyId: tokenRecord.family_id,
    };
  }

  // 4. Token was already used: evaluate 10s Grace Window
  const timeSinceUse = Date.now() - new Date(tokenRecord.used_at).getTime();

  if (timeSinceUse <= REFRESH_GRACE_WINDOW_MS) {
    // Retried request within 10s grace window (e.g. dropped network response)
    // Find active unused token in this family
    const activeRes = await client.query<{ token_hash: string }>(
      `SELECT token_hash FROM refresh_token
       WHERE family_id = $1 AND used_at IS NULL AND expires_at > now()
       ORDER BY expires_at DESC LIMIT 1`,
      [tokenRecord.family_id],
    );

    if (activeRes.rows.length > 0) {
      // Create another replacement token safely
      const replacement = await createRefreshToken(
        client,
        tokenRecord.user_id,
        tokenRecord.family_id,
        tokenRecord.device_id ?? deviceId,
      );
      return {
        rawToken: replacement.rawToken,
        userId: tokenRecord.user_id,
        familyId: tokenRecord.family_id,
      };
    }
  }

  // 5. Replay Attack Detected: token used outside 10s grace window
  // Immediately revoke entire token family and commit to disk so revocation cannot be rolled back
  await client.query('DELETE FROM refresh_token WHERE family_id = $1', [tokenRecord.family_id]);
  await client.query('COMMIT');
  throw new UnauthorizedError(
    'Refresh token reuse detected; entire session has been revoked for security',
  );
}

/**
 * Revokes an entire refresh token family on logout (§BE-05)
 */
export async function revokeTokenFamily(client: PoolClient, rawToken: string): Promise<boolean> {
  const tokenHash = hashRefreshToken(rawToken);
  const res = await client.query<{ family_id: string }>(
    'SELECT family_id FROM refresh_token WHERE token_hash = $1',
    [tokenHash],
  );

  if (res.rows.length > 0 && res.rows[0]) {
    await client.query('DELETE FROM refresh_token WHERE family_id = $1', [res.rows[0].family_id]);
    return true;
  }
  return false;
}
