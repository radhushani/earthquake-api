import { Router } from 'express';
import { listEarthquakesHandler, syncEarthquakes } from '../controllers/earthquake.controller';
import { asyncHandler } from '../middleware/error.middleware';
import { collectRequestData } from '../middleware/requestLogger.middleware';
import { requireAuth } from '../middleware/auth.middleware';

const router = Router();

/**
 * @openapi
 * /api/earthquakes/sync:
 *   post:
 *     summary: Fetch the most recent earthquakes from USGS and store them in DynamoDB
 *     tags: [Earthquakes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: count
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 100 }
 *         description: Number of most-recent earthquakes to fetch and store
 *     responses:
 *       200:
 *         description: Sync completed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string }
 *                 requested: { type: integer }
 *                 stored: { type: integer }
 *                 failed:
 *                   type: integer
 *                   description: Items still unprocessed after batch-write retries were exhausted
 *       401:
 *         description: Unauthorized
 *       502:
 *         description: USGS feed unavailable
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Error' }
 */
router.post('/sync', requireAuth, collectRequestData(), asyncHandler(syncEarthquakes));

/**
 * @openapi
 * /api/earthquakes:
 *   get:
 *     summary: List earthquakes stored in the database, paginated and filterable
 *     tags: [Earthquakes]
 *     parameters:
 *       - in: query
 *         name: minMagnitude
 *         schema: { type: number }
 *       - in: query
 *         name: maxMagnitude
 *         schema: { type: number }
 *       - in: query
 *         name: place
 *         schema: { type: string }
 *         description: Substring match against the earthquake's place description
 *       - in: query
 *         name: alert
 *         schema: { type: string, enum: [green, yellow, orange, red] }
 *       - in: query
 *         name: startTime
 *         schema: { type: integer }
 *         description: Epoch ms lower bound (inclusive)
 *       - in: query
 *         name: endTime
 *         schema: { type: integer }
 *         description: Epoch ms upper bound (inclusive)
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *         description: Opaque pagination cursor returned as `nextCursor` from a previous call
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: A page of earthquakes
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 items:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/Earthquake' }
 *                 count: { type: integer }
 *                 nextCursor: { type: string, nullable: true }
 */
router.get('/', collectRequestData(), asyncHandler(listEarthquakesHandler));

export default router;
