# Requirement traceability — R1–R6

**Legend:** Implemented · Partial · Missing  
**Out of scope for completion claims beyond documented phases:** R10–R17 — extensible only.
**R7–R9** are implemented (see `docs/r7-telemetry-collection.md`, `docs/r8-advanced-slo-evaluation.md`, `docs/r9-evidence-correlation.md`).

---

## Summary

| Req | Status | Primary gaps |
|-----|--------|--------------|
| R1 SLO/SLI/burn/budget/anomaly | **Implemented** | Anomaly UI unused; empty observations common in UI demos |
| R2 Investigate / AI / evidence | **Implemented** | Live LLM optional; `changes.json` not auto-collected |
| R3 Blast / severity | **Implemented** | — |
| R4 Plan + safety | **Implemented** | `editPlan` API without dedicated UI |
| R5 Execute / outbox / worker | **Implemented** | Simulated cluster only |
| R6 Verify / close / lifecycle | **Implemented** | No browser e2e |
| R7 OTel collection / quality | **Implemented** | Live 90s outage is operator drill; CI uses probes/fakes |
| R8 Advanced SLO / merchants | **Implemented** | See `docs/r8-advanced-slo-evaluation.md` |
| R9 Evidence correlation | **Implemented** | See `docs/r9-evidence-correlation.md` |
| R10–R17 | **Missing** | Extensible only |

---

## R1 — SLO evaluation

| Artifact | Location |
|----------|----------|
| Domain | `exclusion.engine`, `sli.engine`, `burn-rate.engine`, `error-budget.engine`, `anomaly.engine`, exclusion Strategy/Spec |
| Use cases | `evaluate-sli`, `evaluate-burn-rate`, `calculate-error-budget`, `detect-anomaly`, `update-slo-configuration`, `collect-observations`, `replay-fixture` |
| Ports | `slo-evaluation-repository`, `slo-config-repository`, `telemetry-repository`, metrics/log/trace query |
| Adapters | PG + in-memory SLO repos; fixture/live telemetry |
| DB | `slo_configs`, `burn_tiers`, `sli_evaluations`, `burn_evaluations`, `error_budget_snapshots`, `request_observations` |
| API | `/api/slo/*`, `/api/telemetry/*` |
| Frontend | `SloPage`, Settings SLO update, Simulation Lab |
| Tests | `r1-slo-engines`, scenarios B/C, additional-controls |

## R2 — Investigation & AI

| Artifact | Location |
|----------|----------|
| Domain | `error-classification`, `evidence-correlation`, `attribution-validation`, mesh semantics |
| Use cases | `investigate-incident`, `correlate-evidence`, `validate-attribution`, `review-attribution`, `retrieve-evidence` |
| Ports | `reasoning`, `ai-analysis-repository`, `attribution-repository`, `evidence-repository` |
| Adapters | LLM + resilient + fallback reasoning; PG evidence/attribution |
| DB | `evidence_records`, `ai_analysis_runs`, `attributions`, `incident_evidence`, … |
| API | `investigate`, `review-attribution`, evidence GET |
| Frontend | Incident detail, Evidence, Review queues, Audit |
| Tests | `r2-*`, malformed/hallucination controls |

## R3 — Blast radius & severity

| Artifact | Location |
|----------|----------|
| Domain | `blast-radius.engine`, `retry-amplification`, `dependency-graph`, `severity.engine` |
| Use cases | `assess-blast-radius`, `determine-severity` |
| Ports | `blast-radius-repository` |
| Adapters | PG/in-memory blast |
| DB | `blast_radius_assessments`; severity on `incidents` |
| API | `blast-radius`, `severity`, `/api/mesh/topology` |
| Frontend | Incident detail, Mesh |
| Tests | `r3-blast-radius-severity`, scenarios D/E |

## R4 — Remediation planning & safety

| Artifact | Location |
|----------|----------|
| Domain | `remediation-planning`, `recovery-ladder`, safety CoR guards |
| Use cases | `propose-remediation`, `evaluate-action-safety`, `edit-plan`, `approve-action`, `reject-action` |
| Ports | remediation / safety / approval repositories |
| Adapters | PG/in-memory |
| DB | `remediation_plans`, `remediation_actions`, `safety_*`, `approvals` |
| API | propose + `/api/remediation/*` (except execute) |
| Frontend | Remediation Center, incident propose/approve |
| Tests | `r4-*`, scenarios F/G |

## R5 — Execution & outbox

| Artifact | Location |
|----------|----------|
| Domain | `remediation-command`, `execution-preconditions` |
| Use cases | `execute-remediation`, `replay-action` |
| Ports | `outbox-repository`, `execution-repository`, `remediation` port |
| Adapters | Simulated cluster, PG outbox/executions, remediation worker |
| DB | `action_executions`, `action_replays`, `outbox_events`, `simulated_config_state` |
| API | `execute`, `replay-action` |
| Frontend | Execute / replay actions |
| Tests | `r5-execution`, worker lease reclaim |

## R6 — Verify, close, reopen

| Artifact | Location |
|----------|----------|
| Domain | `recovery-verification.engine`, `incident-lifecycle` |
| Use cases | `verify-recovery`, `close-incident`, `reopen-incident`, `get-incident-history` |
| Ports | verification, closure, post-action telemetry |
| Adapters | PG + simulated post-action telemetry |
| DB | `verifications`, `incident_closures`, audit + SQL guards |
| API | `verify`, `close`, `reopen`, history/audit |
| Frontend | Verification page, incident lifecycle actions |
| Tests | `r6-*`, scenario H |

## R7 — Advanced OpenTelemetry collection

| Artifact | Location |
|----------|----------|
| Domain | `observation-identity`, `telemetry-quality-policy`, `semantic-convention-mapper`, metric/log/trace normalizers |
| Use cases | `assess-telemetry-health`, `inject-telemetry-fault` |
| Ports | `telemetry-health`, `collector-health` |
| Adapters | Collector health, Tempo `health()`, PG + in-memory health repos |
| Collector | `observability/otel/otel-collector.yaml`, `docker-compose.yml`, `observability/fault-tests/` |
| DB | `003_r7_telemetry_collection.sql` |
| API | `/api/v1/telemetry/*` |
| Frontend | Telemetry Health page |
| Docs | `docs/r7-telemetry-collection.md` |
| Tests | `tests/unit/r7-*.test.js` + architecture suite |

## R8 — Advanced SLO

| Artifact | Location |
|----------|----------|
| Docs | `docs/r8-advanced-slo-evaluation.md` |
| DB | `004_r8_advanced_slo.sql` |
| API | `/api/v1/slo`, `/api/v1/merchants`, `/api/v1/alerts` |

## R9 — Evidence correlation

| Artifact | Location |
|----------|----------|
| Domain | `evidence-correlation-strategies`, `evidence-graph`, `orphan-client-span`, `evidence-completeness`, query budget / label policies |
| Use cases | `run-evidence-correlation`, `retrieve-evidence-investigation` |
| DB | `005_r9_evidence_correlation.sql` |
| API | `/api/v1/incidents/:id/correlate`, `/api/v1/incidents/:id/evidence/*`, `/api/v1/evidence/*` |
| Frontend | `EvidenceCorrelationPanel`, Incident detail + Evidence Explorer |
| Docs | `docs/r9-evidence-correlation.md` |
| Tests | `tests/unit/r9-evidence-correlation.test.js` |

## R10–R17

| Item | Status |
|------|--------|
| Implementation | **Missing** |
| Architecture stance | Keep hexagonal ports ready; **never claim done** |
