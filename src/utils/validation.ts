import { z } from 'zod';

export const syncQuerySchema = z.object({
  count: z.coerce.number().int().min(1).max(100).default(100),
});

export const listQuerySchema = z.object({
  minMagnitude: z.coerce.number().optional(),
  maxMagnitude: z.coerce.number().optional(),
  place: z.string().min(1).max(200).optional(),
  alert: z.enum(['green', 'yellow', 'orange', 'red']).optional(),
  startTime: z.coerce.number().int().optional(), // epoch ms
  endTime: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const analyticsQuerySchema = z
  .object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'startDate must be YYYY-MM-DD'),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'endDate must be YYYY-MM-DD'),
    groupBy: z.enum(['day', 'week', 'month']).default('day'),
    endpoint: z.string().optional(),
  })
  .refine((data) => data.startDate <= data.endDate, {
    message: 'startDate must be before or equal to endDate',
    path: ['startDate'],
  });

export const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});
