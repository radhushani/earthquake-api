/**
 * A single logged API request/response, persisted for analytics.
 * Written by the requestLogger middleware for any route it's attached to.
 */
export interface RequestLog {
  logId: string; // partition key (uuid)
  gsi1pk: 'LOG'; // constant partition key for the "all logs by time" GSI
  timestamp: number; // epoch ms — GSI sort key
  isoDate: string; // ISO string, human-readable + used for date-bucketed queries
  dateBucket: string; // 'YYYY-MM-DD', used to aggregate by day/week/month cheaply
  endpoint: string; // e.g. 'GET /api/earthquakes'
  method: string;
  path: string;
  queryParams: Record<string, unknown>;
  requestBody: Record<string, unknown> | null;
  headers: Record<string, string>; // filtered allow-list of headers, never auth secrets
  statusCode: number;
  durationMs: number;
  ip: string;
  geo: {
    country: string | null;
    region: string | null;
    city: string | null;
  };
  responseMeta: {
    resultCount?: number;
    averageMagnitude?: number | null;
    [key: string]: unknown;
  };
}

export interface AnalyticsQuery {
  startDate: string; // 'YYYY-MM-DD'
  endDate: string; // 'YYYY-MM-DD'
  groupBy: 'day' | 'week' | 'month';
  endpoint?: string;
}

export interface AnalyticsBucket {
  bucket: string; // e.g. '2026-07-21' or '2026-W30'
  requestCount: number;
  averageDurationMs: number;
  averageResultMagnitude: number | null;
}
