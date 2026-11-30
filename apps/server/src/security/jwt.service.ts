import jwt from 'jsonwebtoken';
import type { UserRole } from '@kirana/shared';
import { UnauthorizedError } from '../errors/app-error.js';
import { validateEnv } from '../config/env.js';

export interface AccessTokenClaims {
  sub: string; // user id
  shop_id: string; // shop id
  role: UserRole;
}

export interface AccessTokenPayload extends AccessTokenClaims {
  iat: number;
  exp: number;
}

export const ACCESS_TOKEN_EXPIRY_SECONDS = 15 * 60; // 15 minutes (§8.4)

/**
 * Signs a 15-minute JWT with pinned HS256 algorithm (§BE-04, §8.4)
 */
export function signAccessToken(
  claims: { userId: string; shopId: string; role: UserRole },
  customSecret?: string,
): string {
  const env = validateEnv();
  const secret = customSecret || env.JWT_SECRET;

  return jwt.sign(
    {
      shop_id: claims.shopId,
      role: claims.role,
    },
    secret,
    {
      subject: claims.userId,
      algorithm: 'HS256', // Pinned algorithm
      expiresIn: ACCESS_TOKEN_EXPIRY_SECONDS,
    },
  );
}

/**
 * Verifies an access token ensuring pinned HS256 algorithm and active validity (§BE-04, §8.4)
 * Explicitly rejects alg: 'none' and mismatched signatures.
 */
export function verifyAccessToken(token: string, customSecret?: string): AccessTokenPayload {
  if (!token || typeof token !== 'string') {
    throw new UnauthorizedError('Missing or invalid authentication token');
  }

  const env = validateEnv();
  const secret = customSecret || env.JWT_SECRET;

  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: ['HS256'], // Strictly allowlist HS256 only
      complete: true,
    });

    // Guard against alg: none in header
    if (decoded.header.alg !== 'HS256') {
      throw new UnauthorizedError('Unauthorized token algorithm');
    }

    const payload = decoded.payload as jwt.JwtPayload;
    if (!payload.sub || !payload.shop_id || !payload.role) {
      throw new UnauthorizedError('Malformed token claims');
    }

    return {
      sub: payload.sub,
      shop_id: payload.shop_id,
      role: payload.role as UserRole,
      iat: payload.iat || 0,
      exp: payload.exp || 0,
    };
  } catch (err: any) {
    if (err instanceof UnauthorizedError) {
      throw err;
    }
    if (err.name === 'TokenExpiredError') {
      throw new UnauthorizedError('Authentication token has expired');
    }
    throw new UnauthorizedError('Invalid or corrupted authentication token');
  }
}
