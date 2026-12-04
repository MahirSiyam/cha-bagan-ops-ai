import { z } from 'zod';

const emptyToUndefined = z
  .string()
  .optional()
  .transform((value) => (value && value.trim().length > 0 ? value.trim() : undefined));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  DATABASE_URL: emptyToUndefined,
  DATABASE_SSL: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
  SUPABASE_URL: emptyToUndefined,
  SUPABASE_PUBLISHABLE_KEY: emptyToUndefined,
  /** @deprecated Prefer SUPABASE_PUBLISHABLE_KEY */
  SUPABASE_ANON_KEY: emptyToUndefined,
  SUPABASE_SERVICE_ROLE_KEY: emptyToUndefined,
  READINESS_REQUIRE_DATABASE: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
  TELEMETRY_MODE: z.enum(['fixture', 'live']).default('fixture'),
  FIXTURES_DIR: emptyToUndefined,
  FIXTURE_SCENARIO_CODE: emptyToUndefined,
  PROMETHEUS_URL: z.string().default('http://127.0.0.1:9090'),
  LOKI_URL: z.string().default('http://127.0.0.1:3100'),
  TEMPO_URL: z.string().default('http://127.0.0.1:3200'),
  GIT_CHANGE_URL: emptyToUndefined,
  DEPLOYMENT_CHANGE_URL: emptyToUndefined,
  TELEMETRY_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
  TELEMETRY_RETRY_MAX: z.coerce.number().int().positive().default(2),
  TELEMETRY_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(15000),
  TELEMETRY_POLL_ENABLED: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().default('http://127.0.0.1:4318'),
  OTEL_SDK_DISABLED: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
  CLOCK_MODE: z.enum(['system', 'simulated']).default('system'),
  /** When true, create an active operator profile on first authenticated login. */
  AUTO_PROVISION_OPERATORS: z
    .string()
    .optional()
    .transform((value) => value !== 'false'),
  /** Role assigned on auto-provision (never default to ADMIN in production). */
  DEFAULT_OPERATOR_ROLE: z
    .enum([
      'SRE',
      'PLATFORM_ENGINEER',
      'SERVICE_OWNER',
      'ENGINEERING_MANAGER',
      'ADMIN',
    ])
    .default('SRE'),
  GROQ_API_KEY: emptyToUndefined,
  LLM_MODEL_NAME: emptyToUndefined,
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(12000),
  LLM_CIRCUIT_FAILURE_THRESHOLD: z.coerce.number().int().positive().default(3),
  LLM_CIRCUIT_RESET_MS: z.coerce.number().int().positive().default(30000),
  /** R6 recovery verification */
  MAX_RECOVERY_ATTEMPTS: z.coerce.number().int().positive().default(3),
  VERIFICATION_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),
  MAX_VERIFICATION_AGE_MS: z.coerce.number().int().positive().default(1_800_000),
  POST_ACTION_TELEMETRY_STALE_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(900_000),
});

/**
 * @typedef {z.infer<typeof envSchema> & { supabasePublishableKey?: string }} EnvConfig
 */

/**
 * Validate and load environment configuration.
 * @param {NodeJS.ProcessEnv} [source]
 * @returns {EnvConfig}
 */
export function loadEnv(source = process.env) {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const data = result.data;
  if (data.SUPABASE_URL) {
    try {
      const parsed = new URL(data.SUPABASE_URL);
      if (!parsed.protocol.startsWith('http')) {
        throw new Error('SUPABASE_URL must be http(s)');
      }
    } catch {
      throw new Error('Invalid environment configuration: SUPABASE_URL must be a URL');
    }
  }

  return {
    ...data,
    supabasePublishableKey:
      data.SUPABASE_PUBLISHABLE_KEY ?? data.SUPABASE_ANON_KEY,
  };
}
