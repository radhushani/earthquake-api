import { Router } from 'express';
import { getAnalyticsHandler } from '../controllers/analytics.controller';
import { asyncHandler } from '../middleware/error.middleware';
import { requireAuth } from '../middleware/auth.middleware';

const router = Router();

/**
 * @openapi
 * /api/analytics/requests:
 *   get:
 *     summary: Aggregate stats over collected API request logs
 *     description: >
 *       Returns, per time bucket, the number of requests received, the
 *       average request execution time, and the average earthquake
 *       magnitude returned by /api/earthquakes calls in that bucket.
 *     tags: [Analytics]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: startDate
 *         required: true
 *         schema: { type: string, example: '2026-07-01' }
 *       - in: query
 *         name: endDate
 *         required: true
 *         schema: { type: string, example: '2026-07-25' }
 *       - in: query
 *         name: groupBy
 *         schema: { type: string, enum: [day, week, month], default: day }
 *       - in: query
 *         name: endpoint
 *         schema: { type: string, example: 'GET /api/earthquakes' }
 *         description: Optional filter to a specific endpoint
 *     responses:
 *       200:
 *         description: Aggregated analytics buckets
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 groupBy: { type: string }
 *                 range:
 *                   type: object
 *                   properties:
 *                     startDate: { type: string }
 *                     endDate: { type: string }
 *                 buckets:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       bucket: { type: string, example: '2026-07-21' }
 *                       requestCount: { type: integer }
 *                       averageDurationMs: { type: number }
 *                       averageResultMagnitude: { type: number, nullable: true }
 *       401:
 *         description: Unauthorized
 */
router.get('/requests', requireAuth, asyncHandler(getAnalyticsHandler));

export default router;
