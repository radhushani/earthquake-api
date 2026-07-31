import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),

  AWS_REGION: z.string().default('us-east-1'),
  DYNAMO_ENDPOINT: z.string().optional(),
  AWS_ACCESS_KEY_ID: z.string().default('local'),
  AWS_SECRET_ACCESS_KEY: z.string().default('local'),

  EARTHQUAKES_TABLE: z.string().default('Earthquakes'),
  REQUEST_LOGS_TABLE: z.string().default('RequestLogs'),

  USGS_FEED_URL: z
    .string()
    .default('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_week.geojson'),

  JWT_SECRET: z.string().min(8, 'JWT_SECRET must be set'),
  JWT_EXPIRES_IN: z.string().default('1h'),

  DEMO_USERNAME: z.string().default('admin'),
  DEMO_PASSWORD: z.string().default('admin123'),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(60000),
  RATE_LIMIT_MAX: z.coerce.number().default(100),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('❌ Invalid environment variables:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export type Env = z.infer<typeof envSchema>;
