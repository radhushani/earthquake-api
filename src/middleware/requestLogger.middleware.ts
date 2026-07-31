import { NextFunction, Request, Response } from 'express';
import { saveRequestLog } from '../services/requestLog.service';
import { extractClientIp, resolveGeolocation } from '../services/geolocation.service';
import { logger } from '../utils/logger';

const ALLOWED_HEADERS = ['user-agent', 'accept-language', 'content-type', 'referer'];

function pickHeaders(headers: Request['headers']): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const key of ALLOWED_HEADERS) {
    const value = headers[key];
    if (typeof value === 'string') picked[key] = value;
  }
  return picked; // deliberately excludes Authorization/cookies — never log secrets
}

/**
 * Reusable data-collection middleware. Attach it to any route:
 *
 *   router.get('/earthquakes', collectRequestData(), controller.list)
 *
 * It captures request metadata + timing up front, then persists a full log
 * entry to DynamoDB once the response has finished sending — without
 * blocking or slowing down the response itself (the DB write happens
 * asynchronously off the `res.on('finish')` event, and is never awaited).
 *
 * A route handler can optionally attach extra summary data (e.g. average
 * magnitude of the results) via `res.locals.logMeta` before it responds.
 */
export function collectRequestData() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startedAt = Date.now();
    const startedAtIso = new Date(startedAt).toISOString();

    res.on('finish', () => {
      const durationMs = Date.now() - startedAt;
      const ip = extractClientIp(req);
      const geo = resolveGeolocation(ip);

      // Fire-and-forget: never await this in the request lifecycle.
      saveRequestLog({
        timestamp: startedAt,
        isoDate: startedAtIso,
        dateBucket: startedAtIso.slice(0, 10),
        endpoint: `${req.method} ${req.baseUrl}${req.route?.path ?? req.path}`,
        method: req.method,
        path: req.originalUrl,
        queryParams: req.query as Record<string, unknown>,
        requestBody: req.method === 'GET' ? null : (req.body as Record<string, unknown>),
        headers: pickHeaders(req.headers),
        statusCode: res.statusCode,
        durationMs,
        ip,
        geo,
        responseMeta: (res.locals.logMeta as Record<string, unknown>) ?? {},
      }).catch((err) => logger.error({ err }, 'collectRequestData: failed to save log'));
    });

    next();
  };
}
