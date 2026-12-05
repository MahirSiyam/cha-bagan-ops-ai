import { z } from 'zod';

export const historicalSloBodySchema = z.object({
  runId: z.string().uuid().optional(),
  sloConfigId: z.string().uuid().optional(),
  serviceId: z.string().min(1),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
  evaluatedAt: z.string().datetime().optional(),
  objective: z.number().gt(0).lt(1),
  exclusionRules: z.array(z.string()).optional(),
  observations: z.array(z.record(z.string(), z.unknown())).optional(),
  merchantObservations: z.array(z.record(z.string(), z.unknown())).optional(),
  counterSamples: z
    .array(
      z.object({
        seriesKey: z.string().min(1),
        timestamp: z.string().datetime(),
        value: z.number().nonnegative(),
      }),
    )
    .optional(),
  latencyThresholdMs: z.number().positive().optional(),
  latencyObjective: z.number().gt(0).lt(1).optional(),
  budgetingStrategy: z.enum(['OCCURRENCES', 'TIMESLICES']).optional(),
  sliceDurationSeconds: z.number().int().positive().optional(),
  sliceCondition: z.number().gt(0).lt(1).optional(),
  minEligibleRequests: z.number().int().nonnegative().optional(),
  minCoveragePercent: z.number().min(0).max(100).optional(),
  freshnessMs: z.number().int().positive().optional(),
  previousEvaluationStatus: z.string().nullable().optional(),
  configVersion: z.number().int().positive().optional(),
  persist: z.boolean().optional(),
  assumptions: z.record(z.string(), z.unknown()).optional(),
});

export const patchSloBodySchema = z.object({
  objective: z.number().gt(0).lt(1).optional(),
  windowDays: z.number().int().positive().optional(),
  exclusionRules: z.array(z.string()).optional(),
  budgetingStrategy: z.enum(['OCCURRENCES', 'TIMESLICES']).optional(),
  sliceDurationSeconds: z.number().int().positive().optional(),
  sliceCondition: z.number().gt(0).lt(1).nullable().optional(),
  latencyThresholdMs: z.number().positive().nullable().optional(),
  latencyObjective: z.number().gt(0).lt(1).nullable().optional(),
  minEligibleRequests: z.number().int().nonnegative().optional(),
  minCoveragePercent: z.number().min(0).max(100).optional(),
  freshnessMs: z.number().int().positive().optional(),
  name: z.string().min(1).optional(),
  route: z.string().nullable().optional(),
  merchantId: z.string().regex(/^M-[0-9]+$/).nullable().optional(),
  sliType: z.enum(['AVAILABILITY', 'LATENCY']).optional(),
  burnTiers: z
    .array(
      z.object({
        tier: z.number().int().min(1).max(4),
        longSeconds: z.number().int().positive(),
        shortSeconds: z.number().int().positive(),
        threshold: z.number().positive(),
      }),
    )
    .optional(),
});

export const listQuerySchema = z.object({
  serviceId: z.string().optional(),
  merchantId: z.string().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  status: z.string().optional(),
  limit: z.coerce.number().int().positive().max(500).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

/**
 * @param {import('zod').ZodSchema} schema
 * @param {unknown} data
 */
export function parseOrThrow(schema, data) {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    const err = new Error(message);
    err.name = 'ValidationError';
    /** @type {any} */ (err).status = 400;
    /** @type {any} */ (err).code = 'VALIDATION_ERROR';
    throw err;
  }
  return parsed.data;
}
