import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import crypto from 'node:crypto';
import { appendChangeLog } from './sync.route.js';
import {
  RegisterRequestSchema,
  LoginRequestSchema,
  JoinShopRequestSchema,
  StaffJoinRequestSchema,
  StaffLoginRequestSchema,
  ChangePinRequestSchema,
  RefreshTokenRequestSchema,
  DeleteAccountRequestSchema,
  ROLE_DEFAULT_PERMISSIONS,
  isWithinOfficeHours,
  type UserRole,
  type PermissionFlags,
} from '@kirana/shared';
import { withTransaction, query } from '../db/query.js';
import { ConflictError, ForbiddenError, UnauthorizedError, ValidationError } from '../errors/app-error.js';
import { registerOrGetDeviceCode } from '../utils/device-registry.js';
import {
  hashPassword,
  verifyPassword,
  verifyDummy,
  validatePasswordSecurity,
  signAccessToken,
  createRefreshToken,
  rotateRefreshToken,
  revokeTokenFamily,
  ACCESS_TOKEN_EXPIRY_SECONDS,
} from '../security/index.js';
import { requireOwnerRole, authenticate } from '../middleware/auth.middleware.js';
import { rateLimitConfigs } from '../middleware/rate-limit.js';

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateJoinCode(length: number = 6): string {
  const bytes = crypto.randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return code;
}

export const authRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  /**
   * POST /auth/register (§BE-04)
   * Creates a new shop and OWNER user in a single atomic transaction.
   */
  app.post(
    '/auth/register',
    {
      config: {
        rateLimit: rateLimitConfigs.register,
      },
    },
    async (request, reply) => {
      // 1. Zod schema validation
      const parseResult = RegisterRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        throw new ValidationError(parseResult.error.issues.map((i) => i.message).join(', '));
      }
      const { email, password, shopName } = parseResult.data;

      // 2. Security password check (OWASP blacklist)
      validatePasswordSecurity(password);

      // 3. Normalized email
      const normalizedEmail = email.trim().toLowerCase();

      // 4. Atomic registration transaction
      const response = await withTransaction(async (client) => {
        // Check uniqueness
        const existing = await client.query('SELECT id FROM app_user WHERE lower(email) = $1', [
          normalizedEmail,
        ]);
        if (existing.rows.length > 0) {
          throw new ConflictError('An account with this email address already exists');
        }

        const shopId = crypto.randomUUID();
        const userId = crypto.randomUUID();
        const joinCode = generateJoinCode();

        // Create Shop
        await client.query(
          'INSERT INTO shop (id, name, join_code, last_seq, created_at) VALUES ($1, $2, $3, 0, now())',
          [shopId, shopName, joinCode],
        );

        // Hash password with Argon2id
        const passwordHash = await hashPassword(password);

        // Create User
        await client.query(
          `INSERT INTO app_user (id, shop_id, email, name, password_hash, role, created_at)
           VALUES ($1, $2, $3, $4, $5, 'OWNER', now())`,
          [userId, shopId, normalizedEmail, 'Owner', passwordHash],
        );
        await appendChangeLog(client, shopId, 'user_directory', userId, crypto.randomUUID());

        // Create Refresh Token
        const tokenData = await createRefreshToken(client, userId);
        const bodyDeviceId = typeof (request.body as any)?.deviceId === 'string' ? (request.body as any).deviceId : null;
        const deviceCode = await registerOrGetDeviceCode(client, shopId, bodyDeviceId, userId);

        // Sign 15-minute JWT
        const accessToken = signAccessToken({
          userId,
          shopId,
          role: 'OWNER',
        });

        return {
          accessToken,
          refreshToken: tokenData.rawToken,
          expiresIn: ACCESS_TOKEN_EXPIRY_SECONDS,
          ...(deviceCode ? { deviceCode } : {}),
          user: {
            id: userId,
            shopId,
            email: normalizedEmail,
            name: 'Owner',
            role: 'OWNER' as const,
          },
          shop: {
            id: shopId,
            name: shopName,
            joinCode,
          },
        };
      });

      return reply.code(201).send(response);
    },
  );

  /**
   * POST /auth/login (§BE-04)
   * Authenticates user with uniform error messaging and timing pad protection.
   */
  app.post(
    '/auth/login',
    {
      config: {
        rateLimit: rateLimitConfigs.login,
      },
    },
    async (request, reply) => {
      // 1. Zod schema validation
      const parseResult = LoginRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        throw new ValidationError(parseResult.error.issues.map((i) => i.message).join(', '));
      }
      const { email, password } = parseResult.data;
      const normalizedEmail = email.trim().toLowerCase();

      // 2. Fetch user and shop details
      const userRes = await query<{
        id: string;
        shop_id: string;
        email: string;
        name: string | null;
        password_hash: string;
        role: UserRole;
        shop_name: string;
        join_code: string | null;
      }>(
        `SELECT u.id, u.shop_id, u.email, u.name, u.password_hash, u.role, s.name as shop_name, s.join_code
         FROM app_user u
         JOIN shop s ON u.shop_id = s.id
         WHERE lower(u.email) = $1`,
        [normalizedEmail],
      );

      // 3. User does not exist: execute dummy hash for timing equality (§8.3)
      const user = userRes.rows[0];
      if (userRes.rows.length === 0 || !user) {
        await verifyDummy(password);
        throw new UnauthorizedError('Invalid email or password');
      }

      // 4. Verify password with Argon2id
      const isValid = await verifyPassword(user.password_hash, password);
      if (!isValid) {
        throw new UnauthorizedError('Invalid email or password');
      }

      // 5. Issue new session tokens
      const session = await withTransaction(async (client) => {
        const tokenData = await createRefreshToken(client, user.id);
        const accessToken = signAccessToken({
          userId: user.id,
          shopId: user.shop_id,
          role: user.role,
        });

        const bodyDeviceId = typeof (request.body as any)?.deviceId === 'string' ? (request.body as any).deviceId : null;
        const deviceCode = await registerOrGetDeviceCode(client, user.shop_id, bodyDeviceId, user.id);

        return {
          accessToken,
          refreshToken: tokenData.rawToken,
          expiresIn: ACCESS_TOKEN_EXPIRY_SECONDS,
          ...(deviceCode ? { deviceCode } : {}),
          user: {
            id: user.id,
            shopId: user.shop_id,
            email: user.email,
            ...(user.name ? { name: user.name } : {}),
            role: user.role,
          },
          shop: {
            id: user.shop_id,
            name: user.shop_name,
            ...(user.role === 'OWNER' && user.join_code ? { joinCode: user.join_code } : {}),
          },
        };
      });

      return reply.code(200).send(session);
    },
  );

  /**
   * POST /auth/refresh (§BE-05)
   * Rotates refresh token with 10-second grace window and family revocation.
   */
  app.post(
    '/auth/refresh',
    {
      config: {
        rateLimit: rateLimitConfigs.refresh,
      },
    },
    async (request, reply) => {
      const parseResult = RefreshTokenRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        throw new ValidationError('Refresh token is required');
      }
      const { refreshToken } = parseResult.data;

      const session = await withTransaction(async (client) => {
        const rotated = await rotateRefreshToken(client, refreshToken);

        // Query user and shop data
        const userRes = await client.query<{
          id: string;
          shop_id: string;
          email: string;
          role: UserRole;
          shop_name: string;
          office_start_time: string | null;
          office_end_time: string | null;
        }>(
          `SELECT u.id, u.shop_id, u.email, u.role, s.name as shop_name, s.office_start_time, s.office_end_time
           FROM app_user u
           JOIN shop s ON u.shop_id = s.id
           WHERE u.id = $1`,
          [rotated.userId],
        );

        const user = userRes.rows[0];
        if (userRes.rows.length === 0 || !user) {
          throw new UnauthorizedError('User account not found');
        }

        const accessToken = signAccessToken({
          userId: user.id,
          shopId: user.shop_id,
          role: user.role,
        });

        return {
          accessToken,
          refreshToken: rotated.rawToken,
          expiresIn: ACCESS_TOKEN_EXPIRY_SECONDS,
          user: {
            id: user.id,
            shopId: user.shop_id,
            email: user.email,
            role: user.role,
          },
          shop: {
            id: user.shop_id,
            name: user.shop_name,
            officeStartTime: user.office_start_time ?? null,
            officeEndTime: user.office_end_time ?? null,
          },
        };
      });

      return reply.code(200).send(session);
    },
  );

  /**
   * POST /auth/logout (§BE-05)
   * Revokes the refresh token family.
   */
  app.post('/auth/logout', async (request, reply) => {
    const body = request.body as { refreshToken?: string } | undefined;
    if (body?.refreshToken) {
      await withTransaction(async (client) => {
        await revokeTokenFamily(client, body.refreshToken!);
      });
    }

    return reply.code(200).send({ message: 'Successfully logged out' });
  });

  /**
   * DELETE /account (§BE-06)
   * Deletes the shop and cascades across all tables.
   */
  app.delete(
    '/account',
    {
      preHandler: [requireOwnerRole],
    },
    async (request, reply) => {
      const user = request.user!;

      const parseResult = DeleteAccountRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        throw new ValidationError('Password confirmation is required');
      }
      const { password } = parseResult.data;

      // Verify password
      const userRes = await query<{ password_hash: string }>(
        'SELECT password_hash FROM app_user WHERE id = $1',
        [user.id],
      );

      const userRecord = userRes.rows[0];
      if (userRes.rows.length === 0 || !userRecord) {
        throw new UnauthorizedError('User account not found');
      }

      const isValid = await verifyPassword(userRecord.password_hash, password);
      if (!isValid) {
        throw new UnauthorizedError('Incorrect password confirmation');
      }

      // Execute cascade deletion of shop
      await withTransaction(async (client) => {
        await client.query('DELETE FROM shop WHERE id = $1', [user.shopId]);
      });

      return reply.code(200).send({
        message: 'Account and all associated store data deleted permanently',
      });
    },
  );

  /**
   * POST /auth/join-shop
   * Employee onboarding using the Owner's Shop Join Code.
   * Creates an EMPLOYEE user linked to the existing shop.
   */
  app.post(
    '/auth/join-shop',
    {
      config: {
        rateLimit: rateLimitConfigs.register,
      },
    },
    async (request, reply) => {
      const parseResult = JoinShopRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        throw new ValidationError(parseResult.error.issues.map((i: any) => i.message).join(', '));
      }
      const { joinCode, name, email, password } = parseResult.data;

      validatePasswordSecurity(password);
      const normalizedEmail = email.trim().toLowerCase();
      const normalizedCode = joinCode.trim().toUpperCase();

      const response = await withTransaction(async (client) => {
        const shopRes = await client.query<{ id: string; name: string }>(
          'SELECT id, name FROM shop WHERE upper(join_code) = $1',
          [normalizedCode],
        );
        const shop = shopRes.rows[0];
        if (!shop) {
          throw new UnauthorizedError('Invalid owner shop code');
        }

        const existing = await client.query('SELECT id FROM app_user WHERE lower(email) = $1', [
          normalizedEmail,
        ]);
        if (existing.rows.length > 0) {
          throw new ConflictError('An account with this email address already exists');
        }

        const userId = crypto.randomUUID();
        const username = 'staff_' + crypto.randomBytes(3).toString('hex');
        const passwordHash = await hashPassword(password);
        const defaultPerms = JSON.stringify(ROLE_DEFAULT_PERMISSIONS.SALESMAN);

        await client.query(
          `INSERT INTO app_user (id, shop_id, email, username, name, password_hash, role, permissions, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'SALESMAN', $7::jsonb, now())`,
          [userId, shop.id, normalizedEmail, username, name.trim(), passwordHash, defaultPerms],
        );

        const tokenData = await createRefreshToken(client, userId);
        const accessToken = signAccessToken({
          userId,
          shopId: shop.id,
          role: 'SALESMAN',
        });

        const bodyDeviceId = typeof (request.body as any)?.deviceId === 'string' ? (request.body as any).deviceId : null;
        const deviceCode = await registerOrGetDeviceCode(client, shop.id, bodyDeviceId, userId);

        return {
          accessToken,
          refreshToken: tokenData.rawToken,
          expiresIn: ACCESS_TOKEN_EXPIRY_SECONDS,
          ...(deviceCode ? { deviceCode } : {}),
          user: {
            id: userId,
            shopId: shop.id,
            email: normalizedEmail,
            username,
            name: name.trim(),
            role: 'SALESMAN' as const,
          },
          shop: {
            id: shop.id,
            name: shop.name,
          },
        };
      });

      return reply.code(201).send(response);
    },
  );

  /**
   * GET /auth/staff
   * Owner-only view of the shop's join code and active staff members.
   */
  app.get(
    '/auth/staff',
    {
      preHandler: [requireOwnerRole],
    },
    async (request, reply) => {
      const user = request.user!;
      const shopRes = await query<{ join_code: string | null }>(
        'SELECT join_code FROM shop WHERE id = $1',
        [user.shopId],
      );
      const joinCode = shopRes.rows[0]?.join_code ?? '';

      const staffRes = await query<{
        id: string;
        email: string;
        name: string | null;
        role: 'OWNER' | 'EMPLOYEE';
        created_at: Date;
      }>(
        `SELECT id, email, name, role, created_at
         FROM app_user
         WHERE shop_id = $1
         ORDER BY role DESC, created_at ASC`,
        [user.shopId],
      );

      return reply.code(200).send({
        joinCode,
        staff: staffRes.rows.map((row) => ({
          id: row.id,
          email: row.email,
          name: row.name,
          role: row.role,
          createdAt: row.created_at.toISOString(),
        })),
      });
    },
  );

  /**
   * POST /auth/rotate-code
   * Owner-only endpoint to regenerate the shop invite code.
   */
  app.post(
    '/auth/rotate-code',
    {
      preHandler: [requireOwnerRole],
    },
    async (request, reply) => {
      const user = request.user!;
      const newCode = generateJoinCode();

      await withTransaction(async (client) => {
        await client.query('UPDATE shop SET join_code = $1 WHERE id = $2', [newCode, user.shopId]);
      });

      return reply.code(200).send({ joinCode: newCode });
    },
  );

  /**
   * POST /auth/join (§7, §BE-23)
   * Consumes a one-time Crockford base32 invite code to onboard staff.
   */
  app.post(
    '/auth/join',
    {
      config: {
        rateLimit: rateLimitConfigs.register,
      },
    },
    async (request, reply) => {
      const parseResult = StaffJoinRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        throw new ValidationError(parseResult.error.issues.map((i: any) => i.message).join(', '));
      }

      const { code, name, pin, deviceId } = parseResult.data;
      const codeHash = crypto.createHash('sha256').update(code.trim().toUpperCase()).digest('hex');

      const response = await withTransaction(async (client) => {
        const inviteRes = await client.query<{
          id: string;
          shop_id: string;
          role: 'SALESMAN' | 'STOREMAN';
          permissions: PermissionFlags;
          expires_at: Date;
          used_at: Date | null;
        }>(
          `SELECT id, shop_id, role, permissions, expires_at, used_at
           FROM staff_invite
           WHERE code_hash = $1
           FOR UPDATE`,
          [codeHash],
        );

        const invite = inviteRes.rows[0];
        if (!invite || invite.used_at !== null || new Date(invite.expires_at).getTime() < Date.now()) {
          throw new UnauthorizedError('Invalid or expired invite code');
        }

        const cleanName = name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'staff';
        const suffix = crypto.randomBytes(2).toString('hex');
        const username = `${cleanName}_${suffix}`;

        const userId = crypto.randomUUID();
        const pinHash = await hashPassword(pin);

        await client.query(
          `INSERT INTO app_user (id, shop_id, username, name, password_hash, role, permissions, active, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, now())`,
          [userId, invite.shop_id, username, name.trim(), pinHash, invite.role, JSON.stringify(invite.permissions)],
        );
        await appendChangeLog(client, invite.shop_id, 'user_directory', userId, crypto.randomUUID());

        await client.query('UPDATE staff_invite SET used_at = now(), used_by = $1 WHERE id = $2', [
          userId,
          invite.id,
        ]);

        const shopRes = await client.query<{
          name: string;
          office_start_time: string | null;
          office_end_time: string | null;
        }>('SELECT name, office_start_time, office_end_time FROM shop WHERE id = $1', [
          invite.shop_id,
        ]);
        const shopName = shopRes.rows[0]?.name ?? '';
        const officeStartTime = shopRes.rows[0]?.office_start_time ?? null;
        const officeEndTime = shopRes.rows[0]?.office_end_time ?? null;

        const tokenData = await createRefreshToken(client, userId, undefined, deviceId);
        const accessToken = signAccessToken({
          userId,
          shopId: invite.shop_id,
          role: invite.role,
        });

        await client.query(
          `INSERT INTO audit_log (shop_id, actor_id, action, entity, entity_id, meta)
           VALUES ($1, $2, 'STAFF_JOIN', 'app_user', $3, $4::jsonb)`,
          [invite.shop_id, userId, userId, JSON.stringify({ username, role: invite.role, deviceId })],
        );

        const deviceCode = await registerOrGetDeviceCode(client, invite.shop_id, deviceId, userId);

        return {
          accessToken,
          refreshToken: tokenData.rawToken,
          expiresIn: ACCESS_TOKEN_EXPIRY_SECONDS,
          ...(deviceCode ? { deviceCode } : {}),
          user: {
            id: userId,
            shopId: invite.shop_id,
            username,
            name: name.trim(),
            role: invite.role,
            permissions: invite.permissions,
            version: 1,
          },
          shop: {
            id: invite.shop_id,
            name: shopName,
            officeStartTime,
            officeEndTime,
          },
        };
      });

      return reply.code(201).send(response);
    },
  );

  /**
   * POST /auth/staff-login (§7, §BE-24)
   * PIN-based login for salesmen and storemen.
   */
  app.post(
    '/auth/staff-login',
    {
      config: {
        rateLimit: rateLimitConfigs.login,
      },
    },
    async (request, reply) => {
      const parseResult = StaffLoginRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        throw new ValidationError(parseResult.error.issues.map((i: any) => i.message).join(', '));
      }

      const { username, pin, deviceId } = parseResult.data;
      const normalizedUsername = username.trim().toLowerCase();

      const userRes = await query<{
        id: string;
        shop_id: string;
        username: string;
        name: string | null;
        password_hash: string;
        role: UserRole;
        permissions: PermissionFlags;
        active: boolean;
        shop_name: string;
        office_start_time: string | null;
        office_end_time: string | null;
      }>(
        `SELECT u.id, u.shop_id, u.username, u.name, u.password_hash, u.role, u.permissions, u.active,
                s.name as shop_name, s.office_start_time, s.office_end_time
         FROM app_user u
         JOIN shop s ON u.shop_id = s.id
         WHERE lower(u.username) = $1 AND u.deleted_at IS NULL`,
        [normalizedUsername],
      );

      const user = userRes.rows[0];
      if (!user) {
        await verifyDummy(pin);
        throw new UnauthorizedError('Invalid username or PIN');
      }

      if (user.active === false) {
        throw new UnauthorizedError('Account is disabled');
      }

      if (
        user.role !== 'OWNER' &&
        !isWithinOfficeHours(Date.now(), user.office_start_time, user.office_end_time)
      ) {
        throw new ForbiddenError(
          `Staff login is only allowed during office hours (${user.office_start_time} - ${user.office_end_time} IST)`,
        );
      }

      const isValid = await verifyPassword(user.password_hash, pin);
      if (!isValid) {
        throw new UnauthorizedError('Invalid username or PIN');
      }

      const session = await withTransaction(async (client) => {
        const tokenData = await createRefreshToken(client, user.id, undefined, deviceId);
        const accessToken = signAccessToken({
          userId: user.id,
          shopId: user.shop_id,
          role: user.role,
        });

        const bodyDeviceId = typeof (request.body as any)?.deviceId === 'string' ? (request.body as any).deviceId : null;
        const deviceCode = await registerOrGetDeviceCode(client, user.shop_id, bodyDeviceId, user.id);

        return {
          accessToken,
          refreshToken: tokenData.rawToken,
          expiresIn: ACCESS_TOKEN_EXPIRY_SECONDS,
          ...(deviceCode ? { deviceCode } : {}),
          user: {
            id: user.id,
            shopId: user.shop_id,
            username: user.username,
            ...(user.name ? { name: user.name } : {}),
            role: user.role,
            permissions: user.permissions,
            version: 1,
          },
          shop: {
            id: user.shop_id,
            name: user.shop_name,
            officeStartTime: user.office_start_time ?? null,
            officeEndTime: user.office_end_time ?? null,
          },
        };
      });

      return reply.code(200).send(session);
    },
  );

  /**
   * GET /auth/me (§6.2, §6.4)
   * Fetches latest user role, flags, active state and version.
   */
  app.get(
    '/auth/me',
    {
      preHandler: [authenticate],
    },
    async (request, reply) => {
      const authUser = request.user!;

      const userRes = await query<{
        id: string;
        shop_id: string;
        username: string | null;
        name: string | null;
        role: UserRole;
        permissions: PermissionFlags;
        active: boolean;
      }>(
        'SELECT id, shop_id, username, name, role, permissions, active FROM app_user WHERE id = $1 AND shop_id = $2',
        [authUser.id, authUser.shopId],
      );

      const user = userRes.rows[0];
      if (!user) {
        throw new UnauthorizedError('User not found');
      }

      return reply.code(200).send({
        id: user.id,
        shopId: user.shop_id,
        username: user.username,
        name: user.name,
        role: user.role,
        permissions:
          user.permissions ??
          ROLE_DEFAULT_PERMISSIONS[user.role === 'OWNER' ? 'SALESMAN' : user.role],
        active: user.active,
        version: 1,
      });
    },
  );

  /**
   * POST /auth/change-pin
   * Allows an authenticated staff user to replace their current/temporary 6-digit PIN.
   */
  app.post(
    '/auth/change-pin',
    {
      preHandler: [authenticate],
    },
    async (request, reply) => {
      const authUser = request.user!;
      if (authUser.role === 'OWNER') {
        throw new ForbiddenError('Owners use email and password authentication');
      }

      const parseResult = ChangePinRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        throw new ValidationError(parseResult.error.issues.map((i: any) => i.message).join(', '));
      }

      const { currentPin, newPin } = parseResult.data;

      const userRes = await query<{ password_hash: string }>(
        'SELECT password_hash FROM app_user WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL',
        [authUser.id, authUser.shopId],
      );
      const row = userRes.rows[0];
      if (!row) {
        throw new UnauthorizedError('User not found');
      }

      const valid = await verifyPassword(row.password_hash, currentPin);
      if (!valid) {
        throw new UnauthorizedError('Current PIN is incorrect');
      }

      const newHash = await hashPassword(newPin);
      await withTransaction(async (client) => {
        await client.query('UPDATE app_user SET password_hash = $1 WHERE id = $2 AND shop_id = $3', [
          newHash,
          authUser.id,
          authUser.shopId,
        ]);
        await client.query(
          `INSERT INTO audit_log (shop_id, actor_id, action, entity, entity_id, meta)
           VALUES ($1, $2, 'STAFF_CHANGE_PIN', 'app_user', $2, '{}'::jsonb)`,
          [authUser.shopId, authUser.id],
        );
      });

      return reply.code(200).send({ ok: true });
    },
  );
};
