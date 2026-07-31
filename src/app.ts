import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import swaggerUi from 'swagger-ui-express';
import pinoHttp from 'pino-http';
import { openapiSpec } from './config/swagger';
import { logger } from './utils/logger';
import apiRoutes from './routes';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import { apiRateLimiter } from './middleware/rateLimiter.middleware';
import {env} from "./config/env";

export function createApp(): Express {
  const app = express();

  // --- Security & performance middleware ---
  const isProd = env.NODE_ENV === 'production';

  app.use(
      helmet({
        // helmet's defaults assume HTTPS. Over plain-HTTP localhost they break
        // Safari: WebKit doesn't exempt localhost from upgrade-insecure-requests,
        // so it rewrites ./swagger-ui-bundle.js to https://, the load fails, and
        // #swagger-ui renders empty — a blank white page with no error.
        contentSecurityPolicy: isProd
            ? undefined
            : { useDefaults: true, directives: { upgradeInsecureRequests: null } },
        strictTransportSecurity: isProd,
      })
  );
  app.use(cors()); // SPA runs on a different origin; tighten with an allowlist in production
  app.use(compression()); // gzip responses — meaningful savings on large earthquake list payloads
  app.use(express.json({ limit: '1mb' }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }));
  app.use(apiRateLimiter);

  // --- Docs ---
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapiSpec));
  app.get('/docs.json', (_req, res) => res.json(openapiSpec));

  // --- Health check (excluded from rate limiting concerns / auth) ---
  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));

  // --- API routes ---
  app.use('/api', apiRoutes);

  // --- 404 + centralized error handling ---
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
