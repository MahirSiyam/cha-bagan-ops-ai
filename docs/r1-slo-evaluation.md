# R1 — Deterministic observation and SLO evaluation

Pure domain engines (no DB/network/LLM):

| Engine | File |
|--------|------|
| Exclusions (Strategy + Specification) | `domain/engines/exclusion.engine.js` |
| SLI | `domain/engines/sli.engine.js` |
| Multi-window burn rate | `domain/engines/burn-rate.engine.js` |
| Error budget | `domain/engines/error-budget.engine.js` |
| Anomaly signals | `domain/engines/anomaly.engine.js` |

## Arithmetic (Section 17 alignment)

No separate Section 17 document is present in-repo. Engines use the migration-seeded / SRE multi-window formulas:

- **SLI** = successful eligible ÷ total eligible
- **Error rate** = 1 − SLI = failures ÷ eligible
- **Burn rate** = error rate ÷ (1 − objective)
- **Tier fire** = long-window burn ≥ threshold **AND** short-window burn ≥ threshold
- **Allowed failures** = eligible × (1 − objective)
- **Remaining** = allowed − consumed

Defaults: objective `0.999`, budget window `30` days, exclusion rules from `ops.slo_configs` seed.

Missing long-window history → `INSUFFICIENT_DATA` unless `assumptions.simulateMissingHistory === true` (documented simulation only; never silent fabrication).

## Use cases

`EvaluateSLI`, `EvaluateBurnRate`, `CalculateErrorBudget`, `DetectAnomaly`, `UpdateSLOConfiguration`  
wired in `bootstrap/container.js` and persisted via `SloEvaluationRepository` / `SloConfigRepository` ports.
