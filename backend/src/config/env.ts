import dotenv from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

// Load backend/.env first, then fallback to root .env if present
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz_live?schema=public'),
  DIRECT_URL: z.string().optional().default(''),
  REDIS_URL: z.string().optional().default(''),
  JWT_SECRET: z.string().min(16).default('dev-only-jwt-secret-change-me-in-production'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  ADMIN_EMAIL: z.string().email().default('admin@krikbuzz.live'),
  ADMIN_PASSWORD: z.string().min(8).default('ChangeMeAdmin123!'),
  ADMIN_NAME: z.string().min(1).default('Match Admin'),
  DEMO_MATCH_ID: z.string().min(1).default('demo'),
  SIMULATOR_AUTOSTART: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false' && v !== '0'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(3000),
  OVERS_PER_INNINGS: z.coerce.number().int().min(1).max(50).default(20),
  INSTANCE_ID: z.string().optional().default(''),
  AI_PROVIDER: z.enum(['gemini', 'groq', 'none']).default('gemini'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  AI_COMMENTARY_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(3),
  AI_COMMENTARY_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
  GROQ_API_KEY: z.string().optional().default(''),
  GROQ_MODEL: z.string().default('openai/gpt-oss-20b'),
  AI_COMMENTARY_ONLY_WHEN_VIEWERS: z
    .string()
    .default('false')
    .transform((v) => v.toLowerCase() === 'true' || v === '1'),
  AI_RATE_LIMIT_COOLDOWN_MS: z.coerce.number().int().min(5000).max(600000).default(60000),
  MODERATION_FAILURE_MODE: z.enum(['strict']).default('strict'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  INSTANCE_ID:
    parsed.data.INSTANCE_ID ||
    `${process.env.HOSTNAME || 'node'}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
  CORS_ORIGINS: parsed.data.CORS_ORIGIN.split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
};

export type AppEnv = typeof env;
