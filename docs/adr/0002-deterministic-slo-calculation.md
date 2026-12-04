# ADR 0002 — Deterministic SLO calculation

## Status

Accepted

## Context

SLO/SLI arithmetic must be reproducible for burn alerts, budgets, and anomaly detection. LLM opinion must never invent error rates or fabricate missing history.

## Decision

- Pure domain engines: exclusions (Strategy + Specification), SLI, multi-window burn, error budget, anomaly.
- Burn rate = eligible error rate / (1 − objective); tiers fire only when both windows meet threshold.
- Missing history → `INSUFFICIENT_DATA` / `INSUFFICIENT_DATA` budget basis unless an explicit simulation assumption is documented.
- Persistence and HTTP are adapters around these engines.

## Consequences

- Unit tests can assert arithmetic without I/O.
- Short fixtures cannot claim 30-day measured budgets without simulation flags.
- UI must send valid ISO windows/`evaluatedAt`.
