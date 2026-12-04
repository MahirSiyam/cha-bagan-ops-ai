import { z } from 'zod';

/**
 * Zod Anti-Corruption Layer at the reasoning adapter boundary.
 * Structure only — semantic correctness is validated in the domain engine.
 */

const uncertaintySchema = z.enum(['LOW', 'MEDIUM', 'HIGH']);

const ruledOutSchema = z.object({
  hypothesis: z.string().min(1),
  reason: z.string().min(1),
});

const causeSchema = z
  .object({
    affected_service: z.string().min(1),
    causal_service: z.string().min(1),
    causal_component: z.string().optional(),
    object_kind: z.string().optional(),
    object_name: z.string().optional(),
    field: z.string().optional(),
    previous_value: z.unknown().optional(),
    current_value: z.unknown().optional(),
    commit_sha: z.string().optional(),
    revision_id: z.string().optional(),
    revision_ref: z.string().optional(),
    author: z.string().optional(),
    author_id: z.string().optional(),
    change_timestamp: z.string().optional(),
    committed_at: z.string().optional(),
    mechanism: z.string().optional(),
  })
  .strict();

const baseResultSchema = z.object({
  incident_id: z.string().min(1),
  category: z.enum([
    'USER_ERROR',
    'INTERNAL_SYSTEM_ERROR',
    'MESH_TRAFFIC_EVENT',
    'UNKNOWN',
  ]),
  summary: z.string().min(1),
  cause: causeSchema.nullable().optional(),
  evidence_ids: z.array(z.string().min(1)),
  ruled_out_alternatives: z.array(ruledOutSchema),
  missing_evidence: z.array(z.string()),
  uncertainty: uncertaintySchema,
  mechanism: z.string().optional(),
});

/** Attributed result — empty evidence / alternatives arrays fail validation. */
export const attributedResultSchema = baseResultSchema
  .extend({
    attribution_status: z.literal('ATTRIBUTED'),
    cause: causeSchema,
    evidence_ids: z.array(z.string().min(1)).min(1),
    ruled_out_alternatives: z.array(ruledOutSchema).min(1),
  })
  .strict();

/** Abstention / review result — may have empty evidence when uncertain. */
export const abstentionResultSchema = baseResultSchema
  .extend({
    attribution_status: z.literal('NEEDS_REVIEW'),
    cause: causeSchema.nullable().optional(),
  })
  .strict();

export const attributionOutputSchema = z.union([
  attributedResultSchema,
  abstentionResultSchema,
]);

/**
 * @param {unknown} value
 * @returns {{ success: true, data: z.infer<typeof attributionOutputSchema> } | { success: false, error: z.ZodError }}
 */
export function parseAttributionOutput(value) {
  return attributionOutputSchema.safeParse(value);
}

/**
 * Extract JSON object from model text (fence-tolerant).
 * @param {string} text
 * @returns {unknown}
 */
export function extractJsonObject(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) {
    throw new SyntaxError('Empty model output');
  }

  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1].trim() : trimmed;
  return JSON.parse(candidate);
}
