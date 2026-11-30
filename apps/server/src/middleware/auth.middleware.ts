import type { FastifyRequest, FastifyReply } from 'fastify';
import type { UserRole } from '@kirana/shared';
import { verifyAccessToken } from '../security/jwt.service.js';
import { UnauthorizedError } from '../errors/app-error.js';

export interface AuthenticatedUser {
  id: string;
  shopId: string;
  role: UserRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthenticatedUser;
  }
}

/**
 * Fastify preHandler hook to authenticate requests via JWT Bearer token (§8.4)
 */
export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or malformed Authorization header');
  }

  const token = authHeader.slice(7).trim();
  const claims = verifyAccessToken(token);

  request.user = {
    id: claims.sub,
    shopId: claims.shop_id,
    role: claims.role,
  };
}

/**
 * Fastify preHandler hook ensuring the authenticated user has the 'OWNER' role (§9)
 */
export async function requireOwnerRole(
  request: FastifyRequest,
  _reply: FastifyReply,
): Promise<void> {
  await authenticate(request, _reply);
  if (request.user?.role !== 'OWNER') {
    throw new UnauthorizedError('Operation requires store owner privileges');
  }
}
