import { z } from 'zod';

export const correlateBodySchema = z.object({
  windowStart: z.string().min(1).optional(),
  windowEnd: z.string().min(1).optional(),
  routes: z.array(z.string().min(1)).max(32).optional(),
  merchantId: z.string().min(1).max(64).optional(),
  anomalyType: z.string().min(1).max(128).optional(),
  sloEvaluationId: z.string().uuid().optional(),
  traceIds: z.array(z.string().min(1).max(128)).max(16).optional(),
  requestIds: z.array(z.string().min(1).max(128)).max(16).optional(),
  expandDependencies: z.boolean().optional(),
  skipLiveQueries: z.boolean().optional(),
});

export const evidenceBundleContractSchema = z.object({
  incident_id: z.string(),
  investigation_id: z.string(),
  status: z.enum(['COMPLETE', 'PARTIAL', 'INSUFFICIENT', 'CONFLICTING']),
  scope: z.record(z.unknown()),
  evidence: z.object({
    metrics: z.array(z.unknown()),
    logs: z.array(z.unknown()),
    traces: z.array(z.unknown()),
    configuration_revisions: z.array(z.unknown()),
  }),
  verified_relationships: z.array(z.unknown()),
  candidate_associations: z.array(z.unknown()),
  evidence_gaps: z.array(z.unknown()),
  query_references: z.array(z.unknown()),
  completeness: z.record(z.unknown()),
  query_budget: z.object({
    executed_queries: z.number(),
    remaining_queries: z.number(),
    budget_exhausted: z.boolean(),
  }),
  graph: z.record(z.unknown()).optional(),
});

/**
 * @template {z.ZodTypeAny} T
 * @param {T} schema
 * @param {unknown} data
 * @returns {z.infer<T>}
 */
export function parseOrThrow(schema, data) {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const err = new Error(parsed.error.issues.map((i) => i.message).join('; '));
    /** @type {any} */ (err).status = 400;
    /** @type {any} */ (err).code = 'VALIDATION_ERROR';
    /** @type {any} */ (err).details = parsed.error.issues;
    throw err;
  }
  return parsed.data;
}
