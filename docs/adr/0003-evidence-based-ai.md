# ADR 0003 — Evidence-based AI investigation

## Status

Accepted

## Context

LLM output is untrusted. Attribution must cite real evidence, abstain when ambiguous, and allow human correction.

## Decision

1. Reasoning port: LLM adapter → Zod ACL → domain semantic validation (`attribution-validation.engine`).
2. Hallucinated evidence IDs → reject ATTRIBUTED.
3. Malformed JSON / provider outage → `NEEDS_REVIEW` + deterministic fallback (never invents IDs).
4. LLM never writes incident lifecycle state.
5. Operators confirm/correct via `review-attribution` with audit.

## Consequences

- ATTRIBUTED path is slower but safer.
- Fallback often abstains to NEEDS_REVIEW for INTERNAL signals without complete bundles.
- Prompt-injection residual risk mitigated by post-hoc ID/value checks, not a full sandbox.
