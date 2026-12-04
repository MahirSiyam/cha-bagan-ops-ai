# ADR 0004 — Controller-safe remediation

## Status

Accepted

## Context

Self-healing GitOps controllers and recent human changes make unsupervised mutate-the-cluster actions dangerous. Approval alone must not bypass ownership conflicts.

## Decision

- Remediation ladder proposed by deterministic planning (LLM optional assist, `useLlm: false` in pipeline).
- Safety Chain of Responsibility: REFUSE > HOLD > ALLOW (GitOps ownership REFUSE; recent human/emergency HOLD).
- Execute requires digest match, approval when needed, fresh safety re-check, idempotency key, outbox/worker.
- Cluster apply is **simulated** in this MVP.
- HTTP adapters do **not** accept client `controllerOwned` / `recentChanges` / `operatorAuthorized` bypass flags; use case prefers change-event ports and may only OR-tighten ownership.

## Consequences

- Competing-controller and human-change scenarios escalate/hold correctly when evidence is present.
- Without a populated change-event adapter, ownership derivation falls back carefully — fixture demos must supply evidence ports in tests.
- Real cluster mutate remains R7+ territory.
