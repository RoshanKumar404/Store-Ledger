import fastify, { FastifyInstance, FastifyServerOptions } from 'fastify';
import helmet from '@fastify/helmet';
import { validateEnv, EnvConfig } from './config/env.js';
import { setupErrorHandler } from './errors/error-handler.js';
import { getLoggerConfig, generateRequestId } from './utils/logger.js';
import { setupRateLimiting } from './middleware/rate-limit.js';
import { healthRoutes } from './routes/health.route.js';
import { authRoutes } from './routes/auth.route.js';
import { privacyRoutes } from './routes/privacy.route.js';
import { syncRoutes } from './routes/sync.route.js';
import { staffRoutes } from './routes/staff.route.js';
import { shopRoutes } from './routes/shop.route.js';

export interface BuildAppOptions extends FastifyServerOptions {
  envConfig?: EnvConfig;
}

/**
 * Fastify Application Factory (§BE-01, §BE-03, §BE-04)
 * Follows Dependency Inversion and Factory pattern.
 * Allows instantiation in tests without binding to physical sockets.
 */
export function buildApp(opts: BuildAppOptions = {}): FastifyInstance {
  const isTest = process.env.NODE_ENV === 'test' || opts.envConfig?.NODE_ENV === 'test';
  const env = opts.envConfig || validateEnv();

  const app = fastify({
    bodyLimit: env.MAX_PAYLOAD_BYTES,
    requestTimeout: env.REQUEST_TIMEOUT_MS,
    connectionTimeout: env.CONNECTION_TIMEOUT_MS,
    keepAliveTimeout: env.KEEP_ALIVE_TIMEOUT_MS,
    genReqId: generateRequestId,
    logger: opts.logger ?? getLoggerConfig(isTest),
    trustProxy: true,
    ...opts,
  });

  // 1. Security Headers via @fastify/helmet (§BE-01)
  app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        fontSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });

  // 2. Abuse Controls & Rate Limiting (§BE-03, §8.3)
  setupRateLimiting(app);

  // 3. Global Error & 404 Handlers enforcing contract shape
  setupErrorHandler(app);

  // 4. Register Core Routes
  app.register(healthRoutes);
  app.register(authRoutes);
  app.register(privacyRoutes);
  app.register(syncRoutes);
  app.register(staffRoutes);
  app.register(shopRoutes);

  return app;
}
