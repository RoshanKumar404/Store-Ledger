import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import crypto from 'node:crypto';
import {
  RegisterRequestSchema,
  LoginRequestSchema,
  RefreshTokenRequestSchema,
  DeleteAccountRequestSchema,
} from '@kirana/shared';
import { withTransaction, query } from '../db/query.js';
import { ConflictError, UnauthorizedError, ValidationError } from '../errors/app-error.js';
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
import { requireOwnerRole } from '../middleware/auth.middleware.js';
import { rateLimitConfigs } from '../middleware/rate-limit.js';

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

        // Create Shop
        await client.query(
          'INSERT INTO shop (id, name, last_seq, created_at) VALUES ($1, $2, 0, now())',
          [shopId, shopName],
        );

        // Hash password with Argon2id
        const passwordHash = await hashPassword(password);

        // Create User
        await client.query(
          `INSERT INTO app_user (id, shop_id, email, password_hash, role, created_at)
           VALUES ($1, $2, $3, $4, 'OWNER', now())`,
          [userId, shopId, normalizedEmail, passwordHash],
        );

        // Create Refresh Token
        const tokenData = await createRefreshToken(client, userId);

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
          user: {
            id: userId,
            shopId,
            email: normalizedEmail,
            role: 'OWNER' as const,
          },
          shop: {
            id: shopId,
            name: shopName,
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
        password_hash: string;
        role: 'OWNER' | 'EMPLOYEE';
        shop_name: string;
      }>(
        `SELECT u.id, u.shop_id, u.email, u.password_hash, u.role, s.name as shop_name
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

        return {
          accessToken,
          refreshToken: tokenData.rawToken,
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
          role: 'OWNER' | 'EMPLOYEE';
          shop_name: string;
        }>(
          `SELECT u.id, u.shop_id, u.email, u.role, s.name as shop_name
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
};
