# R9 — Evidence Correlation and Query-Based Investigation Engine

## Scope

Extends R7 telemetry collection and R2 investigation with a **query-driven** evidence correlation pipeline:

- Investigation context per incident (scoped window, dependencies, budget)
- Planned PromQL / LogQL / TraceQL (or equivalent) retrieval via existing ports
- Persistent query provenance
- Six correlation strategies (trace, request, exemplar, labels, temporal, dependency)
- Evidence graph + gap detection + completeness
- Versioned evidence bundles for R10 (attribution consumes bundles; R10 itself is **not** implemented here)

R10+ is **not** implemented.

## Architecture

| Concern | Layer | Module |
|--------|--------|--------|
| Query budget | Domain policy | `evidence-query-budget.policy.js` |
| Label / service identity | Domain policy | `evidence-label-normalization.policy.js` |
| Correlation strategies | Domain | `evidence-correlation-strategies.engine.js` |
| Orphan CLIENT spans | Domain | `orphan-client-span.engine.js` |
| Evidence graph | Domain | `evidence-graph.engine.js` |
| Completeness / bundle contract | Domain | `evidence-completeness.engine.js` |
| Query planning | Domain | `evidence-query-plan.engine.js` |
| Legacy filter correlate | Domain | `evidence-correlation.engine.js` (R2, reused) |
| Orchestration | Application | `run-evidence-correlation.js` |
| Read APIs | Application | `retrieve-evidence-investigation.js` |
| Persistence port | Application | `evidence-investigation-repository.js` |
| PG / in-memory adapters | Infrastructure | `pg-evidence-investigation-repository.js`, `in-memory-…` |
| Query UI links | Infrastructure | `query-ui-links.js` |
| HTTP | Interfaces | `evidence-correlation-routes.js` |
| Composition | Bootstrap | `container.js` |

Domain engines remain pure JavaScript with no LLM, SQL, or telemetry SDK imports.

## Correlation rules (non-negotiable)

- Exact trace / request IDs only — no invented IDs
- Exemplars required for metric→trace joins
- Temporal proximity → `CANDIDATE` / `OCCURRED_NEAR` only; **never** causal proof
- `fx-rates-service` and `fx-rates-cache` stay distinct; ambiguity → gap + review
- Orphan CLIENT spans are preserved; missing SERVER spans are **not** fabricated
- Query load is bounded; budget exhaustion → stop + mark bundle partial/insufficient

## Bundle statuses

`COMPLETE` · `PARTIAL` · `INSUFFICIENT` · `CONFLICTING`

## Database

Migration `supabase/migrations/005_r9_evidence_correlation.sql` adds:

- `ops.evidence_investigations`
- `ops.evidence_queries`
- `ops.evidence_correlations`
- `ops.evidence_correlation_gaps`
- `ops.evidence_bundles`
- `ops.evidence_bundle_items`

Reuses `ops.evidence_records`, `ops.incident_evidence`, `ops.telemetry_gaps`, `ops.audit_events`.

Apply:

```bash
cd backend && npm run db:migrate:005
```

## APIs

Authenticated:

- `POST /api/v1/incidents/:id/correlate`
- `GET /api/v1/incidents/:id/evidence`
- `GET /api/v1/incidents/:id/evidence/graph`
- `GET /api/v1/incidents/:id/evidence/gaps`
- `GET /api/v1/incidents/:id/evidence/bundles`
- `GET /api/v1/incidents/:id/evidence/queries`
- `GET /api/v1/evidence/queries/:queryId`
- `GET /api/v1/evidence/:evidenceId/provenance`

External bodies/contracts validated with Zod at the HTTP edge.

## Frontend

- Incident detail: **Evidence correlation (R9)** panel (run correlation, graph, queries, gaps)
- Evidence Explorer: optional `?incidentId=` shows the same panel; run-scoped evidence remains via existing telemetry API

## Environment

| Variable | Default | Purpose |
|----------|---------|---------|
| `EVIDENCE_MAX_QUERIES_PER_INCIDENT` | 24 | Hard cap per investigation |
| `EVIDENCE_MAX_RETURNED_RECORDS` | 500 | Cap samples/entries/spans persisted |
| `EVIDENCE_MAX_LOOKBACK_MS` | 3600000 | Clamp window |
| `EVIDENCE_MAX_INVESTIGATION_MS` | 300000 | Wall-clock budget |
| `EVIDENCE_MAX_GRAPH_NODES` / `_EDGES` | 500 / 1000 | Graph size |
| `GRAFANA_URL` | unset | Optional Explore links (never invented) |

## Integration with investigation

`investigateIncident` calls `runEvidenceCorrelation` before LLM attribution when wired. Failures soft-fall back to the R2 `correlateEvidence` path so R1–R8 remain functional.

## Verification

```bash
cd backend && npm test -- tests/unit/r9-evidence-correlation.test.js tests/architecture
```

## Known limitations

- Live PromQL expressions are planned for provenance; the MetricsQuery port still executes via `metricName` + labels (adapter contract). Expression text is stored for operator inspection.
- Loki has no standalone UI link unless `GRAFANA_URL` is set.
- Provenance-by-evidence-id does not yet reverse-index all historical queries across incidents.
- Interactive canvas graph UI is tabular (verified vs candidate styling); not a force-directed editor.
- Fixture vs live adapters continue to be selected by `TELEMETRY_MODE` in the composition root.
