import { z } from 'zod';

const emptyToUndefined = z
  .string()
  .optional()
  .transform((value) => (value && value.trim().length > 0 ? value.trim() : undefined));

/** Boolean env flag with an explicit default (unset -> default, 'true'/'false' otherwise). */
const flag = (defaultValue) =>
  z
    .string()
    .optional()
    .transform((value) =>
      value == null || value.trim() === '' ? defaultValue : value.trim().toLowerCase() === 'true',
    );

const positiveInt = (defaultValue) => z.coerce.number().int().positive().default(defaultValue);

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
  /** Autonomous telemetry pipeline (poll worker -> detection). */
  TELEMETRY_QUERY_WINDOW_MS: positiveInt(60_000),
  TELEMETRY_QUERY_OVERLAP_MS: z.coerce.number().int().nonnegative().default(5_000),
  TELEMETRY_REQUEST_TIMEOUT_MS: positiveInt(10_000),
  TELEMETRY_MAX_CATCHUP_MS: positiveInt(3_600_000),
  TELEMETRY_STALE_MS: positiveInt(60_000),
  TELEMETRY_BACKOFF_MAX_MS: positiveInt(300_000),
  TELEMETRY_LEASE_TTL_MS: positiveInt(45_000),
  TELEMETRY_SLI_BUCKET_MS: positiveInt(60_000),
  TELEMETRY_POLL_SERVICE_IDS: emptyToUndefined,
  TELEMETRY_POLL_RUN_ID: emptyToUndefined,
  TELEMETRY_MAX_OBSERVATIONS_PER_POLL: positiveInt(500),
  TELEMETRY_LOG_PAGE_LIMIT: positiveInt(1000),
  TELEMETRY_LOG_MAX_PAGES: positiveInt(10),
  /** Opt-in: allow an SLI from Loki request logs when Prometheus has no data (needs successes in logs). */
  TELEMETRY_ALLOW_LOG_ONLY_SLI: flag(false),
  AUTO_DETECTION_ENABLED: flag(true),
  AUTO_DETECTION_MIN_ELIGIBLE_REQUESTS: positiveInt(1),
  AUTO_INVESTIGATION_ENABLED: flag(true),
  AUTO_PLAN_PROPOSAL_ENABLED: flag(false),
  /** Telemetry schema contract (metric/label names). Defaults are documented, not assumed. */
  PROM_REQUESTS_METRIC: z.string().default('http_requests_total'),
  PROM_DURATION_METRIC: z.string().default('http_request_duration_seconds'),
  PROM_LABEL_SERVICE: z.string().default('service'),
  PROM_LABEL_STATUS: z.string().default('status_code'),
  PROM_LABEL_ROUTE: z.string().default('route'),
  PROM_LABEL_POD: z.string().default('pod'),
  PROM_LABEL_VERSION: z.string().default('version'),
  PROM_LABEL_CANARY: z.string().default('canary'),
  PROM_LABEL_MESH_REJECTED: z.string().default('mesh_rejected'),
  PROM_LABEL_TRAFFIC_SOURCE: z.string().default('traffic_source'),
  PROM_LABEL_ATTEMPT: z.string().default('attempt'),
  PROM_LABEL_RUN: emptyToUndefined,
  LOKI_LABEL_SERVICE: z.string().default('service_name'),
  LOKI_STATUS_FIELD: z.string().default('status_code'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().default('http://127.0.0.1:4318'),
  OTEL_COLLECTOR_HEALTH_URL: z.string().default('http://127.0.0.1:13133'),
  OTEL_SDK_DISABLED: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
  /** R7: allow POST /api/v1/telemetry/faults/* in local simulation only. */
  TELEMETRY_FAULT_INJECTION_ENABLED: flag(true),
  TELEMETRY_RECOVERING_WINDOW_MS: positiveInt(120_000),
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
  /** Optional Grafana Explore base for evidence query UI links (R9). */
  GRAFANA_URL: emptyToUndefined,
  /** R9 evidence investigation query budgets */
  EVIDENCE_MAX_QUERIES_PER_INCIDENT: positiveInt(24),
  EVIDENCE_MAX_CONCURRENT_QUERIES: positiveInt(4),
  EVIDENCE_MAX_RETURNED_RECORDS: positiveInt(500),
  EVIDENCE_MAX_LOOKBACK_MS: positiveInt(3_600_000),
  EVIDENCE_QUERY_TIMEOUT_MS: positiveInt(2_500),
  EVIDENCE_MAX_INVESTIGATION_MS: positiveInt(300_000),
  EVIDENCE_MAX_GRAPH_NODES: positiveInt(500),
  EVIDENCE_MAX_GRAPH_EDGES: positiveInt(1_000),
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
