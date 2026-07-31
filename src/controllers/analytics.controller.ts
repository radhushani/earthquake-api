import { Request, Response } from 'express';
import { getRequestAnalytics } from '../services/requestLog.service';
import { analyticsQuerySchema } from '../utils/validation';

/**
 * Returns, per bucket (day/week/month) in the requested range:
 *  - requestCount: number of API requests received
 *  - averageDurationMs: mean request execution time
 *  - averageResultMagnitude: mean magnitude across earthquakes returned by
 *    /api/earthquakes calls in that bucket (null if no data)
 */
export async function getAnalyticsHandler(req: Request, res: Response): Promise<void> {
  const query = analyticsQuerySchema.parse(req.query);
  const buckets = await getRequestAnalytics(query);
  res.status(200).json({ groupBy: query.groupBy, range: { startDate: query.startDate, endDate: query.endDate }, buckets });
}
