import 'dotenv/config';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().max(65535).default(3000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters long'),
  JWT_EXPIRES_IN: z.string().min(1).default('7d'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),

  // Phase 2 commerce configuration
  TRAVEL_SPEED_KMPH: z.coerce.number().positive().max(120).default(24),
  ROUTE_DISTANCE_MULTIPLIER: z.coerce.number().min(1).max(3).default(1.3),
  ORDER_CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().max(3600).default(300),
  HIGH_VALUE_THRESHOLD_INR: z.coerce.number().int().positive().default(2000),
  SIMULATOR_STEP_SECONDS: z.coerce.number().int().positive().max(3600).default(30),
  SIMULATOR_POLL_INTERVAL_MS: z.coerce.number().int().positive().max(60000).default(5000),
  SIMULATOR_ENABLED: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))
    .default(true),

  // Phase 3 MCP configuration
  MCP_ALLOWED_HOSTS: z.string().optional(),

  // Phase 4 Genie agent configuration
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).optional(),
  MCP_BASE_URL: z.string().url().optional(),
  AGENT_MAX_TOOL_ROUNDS: z.coerce.number().int().positive().max(20).default(8),
  AGENT_TIMEOUT_MS: z.coerce.number().int().positive().max(300000).default(30000),
});

export type AppEnv = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}

export const ALLOWED_CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Pune',
] as const;

export const ALLOWED_DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;

export type AllowedCity = (typeof ALLOWED_CITIES)[number];
export type AllowedDiet = (typeof ALLOWED_DIETS)[number];
