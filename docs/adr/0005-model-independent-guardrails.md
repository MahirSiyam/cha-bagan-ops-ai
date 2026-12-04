# ADR 0005 — Model-independent guardrails

## Status

Accepted

## Context

Providers change; models hallucinate; transports fail. Product authority must remain in deterministic policies and human control.

## Decision

- Provider-independent `Reasoning` port; composition selects Groq/stub via env.
- Resilience: circuit breaker, retry budget, bulkhead on outbound HTTP; resilient reasoning wrapper.
- Authorization matrix in domain (`role-permissions`); privileged use cases call `assertPermission`.
- Close requires VERIFYING + fresh PASSED verification + budget fields — AI cannot close.
- Secrets via env; request logger redacts Authorization; frontend never receives service-role or DB URLs.
- Default auto-provision role is **SRE**, not ADMIN.

## Consequences

- Disabling `GROQ_API_KEY` yields deterministic fallback without code changes.
- Operators may need explicit promotion for ADMIN-only actions (`MANAGE_OPERATORS`).
- Guardrails are incomplete without HTTP Zod on all bodies — residual validation debt remains.
