import { Router } from 'express';
import earthquakeRoutes from './earthquake.routes';
import analyticsRoutes from './analytics.routes';
import authRoutes from './auth.routes';

const router = Router();

router.use('/earthquakes', earthquakeRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/auth', authRoutes);

export default router;
