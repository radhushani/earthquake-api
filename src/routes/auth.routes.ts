import { Router } from 'express';
import { login } from '../controllers/auth.controller';
import { asyncHandler } from '../middleware/error.middleware';

const router = Router();

/**
 * @openapi
 * /api/auth/token:
 *   post:
 *     summary: Obtain a JWT access token
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [username, password]
 *             properties:
 *               username: { type: string, example: admin }
 *               password: { type: string, example: admin123 }
 *     responses:
 *       200:
 *         description: JWT issued
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token: { type: string }
 *                 expiresIn: { type: string, example: 1h }
 *       401:
 *         description: Invalid credentials
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Error' }
 */
router.post('/token', asyncHandler(login));

export default router;
