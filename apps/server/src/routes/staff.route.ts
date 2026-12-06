import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import crypto from 'node:crypto';
import {
  StaffInviteRequestSchema,
  StaffPatchRequestSchema,
  ROLE_DEFAULT_PERMISSIONS,
  type PermissionFlags,
} from '@kirana/shared';
import { requireOwnerRole } from '../middleware/auth.middleware.js';
import { appendChangeLog } from './sync.route.js';
import { withTransaction, query } from '../db/query.js';
import { NotFoundError, ValidationError } from '../errors/app-error.js';
import { hashPassword } from '../security/index.js';

// Crockford Base32 alphabet (§7)
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function generateCrockfordCode(length: number = 8): string {
  const bytes = crypto.randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CROCKFORD_ALPHABET[bytes[i]! % CROCKFORD_ALPHABET.length];
  }
  return code;
}

function hashCode(code: string): string {
  return crypto.createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
}

export const staffRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  // All endpoints in /staff require the store OWNER role (§7, §BE-25)
  app.addHook('preHandler', requireOwnerRole);

  /**
   * POST /staff/invites (§BE-23)
   * Creates a one-time 40-bit Crockford base32 invite code with 48h expiry.
   */
  app.post('/staff/invites', async (request, reply) => {
    const parseResult = StaffInviteRequestSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError(parseResult.error.issues.map((i) => i.message).join(', '));
    }

    const { role, permissions } = parseResult.data;
    const owner = request.user!;

    const rawCode = generateCrockfordCode(8);
    const codeHash = hashCode(rawCode);
    const inviteId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48 hours (§7)

    // Merge custom permission overrides onto role defaults
    const finalPermissions: PermissionFlags = {
      ...ROLE_DEFAULT_PERMISSIONS[role],
      ...(permissions || {}),
    };

    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO staff_invite (id, shop_id, code_hash, role, permissions, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
        [inviteId, owner.shopId, codeHash, role, JSON.stringify(finalPermissions), owner.id, expiresAt],
      );

      // Audit row (§7, §BE-25)
      await client.query(
        `INSERT INTO audit_log (shop_id, actor_id, action, entity, entity_id, meta)
         VALUES ($1, $2, 'STAFF_INVITE_CREATE', 'staff_invite', $3, $4::jsonb)`,
        [owner.shopId, owner.id, inviteId, JSON.stringify({ role, expiresAt: expiresAt.toISOString() })],
      );
    });

    return reply.code(201).send({
      id: inviteId,
      code: rawCode, // Raw code returned ONLY once
      role,
      expiresAt: expiresAt.toISOString(),
    });
  });

  /**
   * GET /staff (§BE-25)
   * Lists all staff members in the store.
   */
  app.get('/staff', async (request, reply) => {
    const owner = request.user!;

    const res = await query<{
      id: string;
      username: string | null;
      email: string | null;
      name: string | null;
      role: string;
      permissions: PermissionFlags;
      active: boolean;
      created_at: Date;
    }>(
      `SELECT id, username, email, name, role, permissions, active, created_at
       FROM app_user
       WHERE shop_id = $1 AND role <> 'OWNER' AND deleted_at IS NULL
       ORDER BY created_at ASC`,
      [owner.shopId],
    );

    return reply.code(200).send({
      staff: res.rows.map((r) => ({
        id: r.id,
        username: r.username,
        email: r.email,
        name: r.name,
        role: r.role,
        permissions: r.permissions,
        active: r.active,
        createdAt: r.created_at.toISOString(),
      })),
    });
  });

  /**
   * PATCH /staff/:id (§BE-25)
   * Updates staff permissions, role, or display name.
   */
  app.patch('/staff/:id', async (request, reply) => {
    const parseResult = StaffPatchRequestSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError(parseResult.error.issues.map((i) => i.message).join(', '));
    }

    const { id } = request.params as { id: string };
    const { name, role, permissions } = parseResult.data;
    const owner = request.user!;

    const updatedUser = await withTransaction(async (client) => {
      const currentRes = await client.query<{
        id: string;
        role: 'SALESMAN' | 'STOREMAN';
        permissions: PermissionFlags;
      }>(
        'SELECT id, role, permissions FROM app_user WHERE shop_id = $1 AND id = $2 AND role <> \'OWNER\'',
        [owner.shopId, id],
      );

      const current = currentRes.rows[0];
      if (!current) {
        throw new NotFoundError('Staff member not found');
      }

      const nextRole = role ?? current.role;
      const nextPermissions: PermissionFlags = {
        ...current.permissions,
        ...(permissions ?? {}),
      };

      await client.query(
        `UPDATE app_user
         SET role = $3, permissions = $4::jsonb ${name !== undefined ? ', name = $5' : ''}
         WHERE shop_id = $1 AND id = $2`,
        name !== undefined
          ? [owner.shopId, id, nextRole, JSON.stringify(nextPermissions), name.trim()]
          : [owner.shopId, id, nextRole, JSON.stringify(nextPermissions)],
      );

      await client.query(
        `INSERT INTO audit_log (shop_id, actor_id, action, entity, entity_id, meta)
         VALUES ($1, $2, 'STAFF_UPDATE', 'app_user', $3, $4::jsonb)`,
        [owner.shopId, owner.id, id, JSON.stringify({ role: nextRole, permissions: nextPermissions, name })],
      );
      await appendChangeLog(client, owner.shopId, 'user_directory', id, `user_upd:${id}:${Date.now()}`);

      return { id, role: nextRole, permissions: nextPermissions };
    });

    return reply.code(200).send(updatedUser);
  });

  /**
   * POST /staff/:id/deactivate (§BE-25)
   * Deactivates a staff member and immediately revokes all refresh token sessions.
   */
  app.post('/staff/:id/deactivate', async (request, reply) => {
    const { id } = request.params as { id: string };
    const owner = request.user!;

    await withTransaction(async (client) => {
      const res = await client.query(
        'UPDATE app_user SET active = false WHERE shop_id = $1 AND id = $2 AND role <> \'OWNER\'',
        [owner.shopId, id],
      );
      if (res.rowCount === 0) {
        throw new NotFoundError('Staff member not found');
      }

      // Revoke all refresh families immediately (§7, §BE-25)
      await client.query('DELETE FROM refresh_token WHERE user_id = $1', [id]);

      await client.query(
        `INSERT INTO audit_log (shop_id, actor_id, action, entity, entity_id, meta)
         VALUES ($1, $2, 'STAFF_DEACTIVATE', 'app_user', $3, '{}'::jsonb)`,
        [owner.shopId, owner.id, id],
      );
      await appendChangeLog(client, owner.shopId, 'user_directory', id, `user_deact:${id}:${Date.now()}`);
    });

    return reply.code(200).send({ success: true });
  });

  /**
   * POST /staff/:id/reactivate (§BE-25)
   * Reactivates a staff member.
   */
  app.post('/staff/:id/reactivate', async (request, reply) => {
    const { id } = request.params as { id: string };
    const owner = request.user!;

    await withTransaction(async (client) => {
      const res = await client.query(
        'UPDATE app_user SET active = true WHERE shop_id = $1 AND id = $2 AND role <> \'OWNER\'',
        [owner.shopId, id],
      );
      if (res.rowCount === 0) {
        throw new NotFoundError('Staff member not found');
      }

      await client.query(
        `INSERT INTO audit_log (shop_id, actor_id, action, entity, entity_id, meta)
         VALUES ($1, $2, 'STAFF_REACTIVATE', 'app_user', $3, '{}'::jsonb)`,
        [owner.shopId, owner.id, id],
      );
      await appendChangeLog(client, owner.shopId, 'user_directory', id, `user_react:${id}:${Date.now()}`);
    });

    return reply.code(200).send({ success: true });
  });

  /**
   * POST /staff/:id/reset-pin (§BE-25)
   * Resets staff PIN to a random 6-digit PIN and revokes existing sessions.
   */
  app.post('/staff/:id/reset-pin', async (request, reply) => {
    const { id } = request.params as { id: string };
    const owner = request.user!;

    // Generate random 6-digit PIN
    const tempPin = Math.floor(100000 + Math.random() * 900000).toString();
    const pinHash = await hashPassword(tempPin);

    await withTransaction(async (client) => {
      const res = await client.query(
        'UPDATE app_user SET password_hash = $3 WHERE shop_id = $1 AND id = $2 AND role <> \'OWNER\'',
        [owner.shopId, id, pinHash],
      );
      if (res.rowCount === 0) {
        throw new NotFoundError('Staff member not found');
      }

      // Revoke all refresh families immediately (§7, §BE-25)
      await client.query('DELETE FROM refresh_token WHERE user_id = $1', [id]);

      await client.query(
        `INSERT INTO audit_log (shop_id, actor_id, action, entity, entity_id, meta)
         VALUES ($1, $2, 'STAFF_RESET_PIN', 'app_user', $3, '{}'::jsonb)`,
        [owner.shopId, owner.id, id],
      );
    });

    return reply.code(200).send({ tempPin });
  });

  /**
   * DELETE /staff/:id
   * Permanently removes a non-owner staff member and revokes their tokens.
   */
  app.delete('/staff/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const owner = request.user!;

    await withTransaction(async (client) => {
      await client.query('DELETE FROM refresh_token WHERE user_id = $1', [id]);
      const res = await client.query(
        `UPDATE app_user
         SET active = false,
             deleted_at = now(),
             username = 'del_' || substring(replace(id::text, '-', '') from 1 for 16)
         WHERE shop_id = $1 AND id = $2 AND role <> 'OWNER' AND deleted_at IS NULL`,
        [owner.shopId, id],
      );
      if (res.rowCount === 0) {
        throw new NotFoundError('Staff member not found');
      }

      await client.query(
        `INSERT INTO audit_log (shop_id, actor_id, action, entity, entity_id, meta)
         VALUES ($1, $2, 'STAFF_DELETE', 'app_user', $3, '{}'::jsonb)`,
        [owner.shopId, owner.id, id],
      );
      await appendChangeLog(client, owner.shopId, 'user_directory', id, `user_del:${id}:${Date.now()}`);
    });

    return reply.code(200).send({ success: true });
  });

  /**
   * GET /audit (§BE-25, §BE-33)
   * Keyset-paged audit log, newest first.
   */
  app.get('/audit', async (request, reply) => {
    const owner = request.user!;
    const limit = 50;
    const rawCursor = (request.query as { cursor?: string })?.cursor;
    const cursorId = rawCursor ? Number.parseInt(rawCursor, 10) : null;
    if (rawCursor !== undefined && (!Number.isFinite(cursorId) || (cursorId ?? 0) <= 0)) {
      throw new ValidationError('Invalid audit cursor');
    }

    const sql = cursorId
      ? `SELECT id, actor_id, action, entity, entity_id, meta, at
         FROM audit_log
         WHERE shop_id = $1 AND id < $2
         ORDER BY id DESC
         LIMIT $3`
      : `SELECT id, actor_id, action, entity, entity_id, meta, at
         FROM audit_log
         WHERE shop_id = $1
         ORDER BY id DESC
         LIMIT $2`;
    const params = cursorId ? [owner.shopId, cursorId, limit + 1] : [owner.shopId, limit + 1];

    const res = await query<{
      id: string;
      actor_id: string;
      action: string;
      entity: string | null;
      entity_id: string | null;
      meta: Record<string, unknown>;
      at: Date;
    }>(sql, params);

    const hasMore = res.rows.length > limit;
    const slice = hasMore ? res.rows.slice(0, limit) : res.rows;
    const entries = slice.map((r) => ({
      id: r.id,
      actorId: r.actor_id,
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id,
      meta: r.meta,
      at: r.at.toISOString(),
    }));
    const nextCursor = hasMore ? entries[entries.length - 1]?.id : undefined;

    return reply.code(200).send({
      entries,
      logs: entries,
      nextCursor,
      hasMore,
    });
  });
};
