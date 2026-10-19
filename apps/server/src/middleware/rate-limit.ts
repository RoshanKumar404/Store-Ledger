import type { FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';

/**
 * Rate limiting configuration per §8.3 Table
 */
export async function setupRateLimiting(app: FastifyInstance): Promise<void> {
  await app.register(rateLimit, {
    global: false, // Per-route explicit limits
    addHeadersOnExceeding: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
    },
    addHeaders: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
      'retry-after': true,
    },
    errorResponseBuilder: (_request, context) => {
      const retryAfterSeconds = Math.max(1, Math.ceil(context.ttl / 1000));
      return {
        error: {
          code: 'TOO_MANY_REQUESTS',
          message: `Rate limit exceeded. Please retry after ${retryAfterSeconds} seconds.`,
        },
      };
    },
  });
}

// Route-specific rate limit options (§8.3)
export const rateLimitConfigs = {
  login: {
    max: () => (process.env.NODE_ENV === 'test' ? 10000 : 10),
    timeWindow: '1 minute',
  },
  register: {
    max: () => (process.env.NODE_ENV === 'test' ? 10000 : 5),
    timeWindow: '1 hour',
  },
  refresh: {
    max: () => (process.env.NODE_ENV === 'test' ? 10000 : 60),
    timeWindow: '1 minute',
  },
  health: {
    max: () => (process.env.NODE_ENV === 'test' ? 10000 : 60),
    timeWindow: '1 minute',
  },
  default: {
    max: () => (process.env.NODE_ENV === 'test' ? 10000 : 300),
    timeWindow: '1 minute',
  },
};
