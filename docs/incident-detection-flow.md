# Incident detection flow

Everything on the path from "a request failed" to "an incident exists" is deterministic and
rule-based. The LLM is only used afterwards, to investigate.

## Decision pipeline (one poll cycle, one service)

```
Prometheus aggregates ─┐
                       ├─▶ correlate ─▶ source = METRICS | REQUESTS | NONE
Loki request logs ─────┘                       │
                                               ├─ NONE ─▶ recorded INSUFFICIENT_EVIDENCE (no incident)
                                               ▼
            exclusion strategy (ACTIVE_CANARY, MESH_LOCAL_REJECTION, DUPLICATE_RETRY, OFF_EDGE_PATH)
                                               ▼
                    SLI  ·  burn-rate tiers  ·  error budget   (existing engines)
                                               ▼
                                  anomaly engine ─▶ signals + incidentWorthy
                                               ▼
                 incidentWorthy? ── no ──▶ persist bucketed SLI, no incident
                       │ yes
                       ▼
        open incident for fingerprint "slo-anomaly:<service>" in this run?
              yes ─▶ record detection (bucketed), reuse incident
              no  ─▶ create incident (DETECTED); link `recurrence_of` if a resolved one exists
                       ▼
        auto-investigation (existing R2 use case; soft-fail; never executes remediation)
```

## What opens an incident

| Signal (anomaly engine) | Meaning |
|---|---|
| `SLI_BELOW_OBJECTIVE` | eligible-request SLI below the configured objective |
| `BURN_TIER_n_FIRED` | both windows of burn tier *n* exceed its threshold (evaluated only when real telemetry coverage spans both windows) |
| `ERROR_BUDGET_EXHAUSTED` | budget consumed ≥ 100 % |

`incidentWorthy` requires one of these **and** at least `AUTO_DETECTION_MIN_ELIGIBLE_REQUESTS`
eligible requests on an edge-path service. Data-quality warnings (`ZERO_ELIGIBLE`, partial
coverage…) keep `anomalyDetected=true` for the SLO page but do **not** open incidents.

| `notWorthyReason` | Cause |
|---|---|
| `WITHIN_OBJECTIVE` | healthy |
| `ALL_TRAFFIC_EXCLUDED` | every request was excluded (canary / mesh-local / duplicate retry / off-edge) |
| `NO_ELIGIBLE_TRAFFIC` | nothing eligible in the window |
| `OFF_EDGE_SERVICE` | the service is not on the user-visible edge path |
| `BELOW_MIN_ELIGIBLE_REQUESTS` | too little traffic to justify an incident |

## Exclusions

| Rule | Excludes | Needs |
|---|---|---|
| `ACTIVE_CANARY` | requests served by an active canary | `canary` label |
| `MESH_LOCAL_REJECTION` | rejections produced by the mesh sidecar before the service | `mesh_rejected` label |
| `OFF_EDGE_PATH` | internal traffic that is not user-visible | `traffic_source` label |
| `DUPLICATE_RETRY` | retries (`attempt > 1`) of an already-counted request | `attempt` label |

The aggregate path reuses the same specifications as the request path; there are no
scenario-specific branches. If the label a configured rule depends on is missing for failing
traffic, the result is `INSUFFICIENT_CLASSIFICATION`, never a guess.

## Scenario behaviour (derived from evidence, not hard-coded)

| Scenario | Evidence | Result |
|---|---|---|
| A, D, F, H (edge 5xx / 503) | eligible failures push SLI below the objective | incident |
| B (canary) | failures only on `canary=true` | excluded ⇒ no incident |
| C (mesh-local) | 429 with `mesh_rejected=true` | excluded ⇒ no incident |
| E (single pod) | failures concentrated on one pod | incident by the same SLI rule; the concentration is reported as `singlePodFailure` |
| G (internal ledger) | `traffic_source=internal` failures | excluded as off-edge (`ALL_TRAFFIC_EXCLUDED` / `OFF_EDGE_SERVICE`) ⇒ no incident |
| Insufficient / unavailable telemetry | `NO_DATA`, `STALE`, `ZERO_TRAFFIC`, missing labels, source down | recorded, no incident |

(The letters are only labels for the official fixtures; the code never branches on them.)

## Dedupe, recurrence, idempotency

- Fingerprint `slo-anomaly:<serviceId>`, scoped by run. The database allows one open incident per fingerprint; concurrent creators converge on the same incident.
- Repeated polls of the same failure keep the incident and write one detection per time bucket (`unique(incident_id, bucket_key)`).
- After `RESOLVED`, a new failure creates a new incident with `recurrence_of` set.
- SLI, burn and budget rows are upserted per `(run, config, bucket)`.

## Connection to investigation and remediation

- The investigation window starts from the incident's own detection timestamp.
- Safety is unchanged: the safety chain (`HOLD` / `REFUSE` / `ESCALATE`) and human approval still gate every remediation. Auto-investigation never executes anything; plan proposal is off by default (`AUTO_PLAN_PROPOSAL_ENABLED=false`) and even when on only produces a proposal.
- If the LLM provider is unavailable, detection is unaffected: the incident stays `DETECTED` and the failure is audited.
- No LLM configuration is touched by this feature.

## Incident lifecycle (unchanged)

`DETECTED → ATTRIBUTING → ATTRIBUTED | NEEDS_REVIEW → PLANNING → AWAITING_APPROVAL → EXECUTING → VERIFYING → RESOLVED` (or `ESCALATED`), enforced by the existing database state machine. An
incident is closed by the existing verify/close flow after recovery is verified; the poll worker
does not resolve incidents.

## Limits

- Detection latency is bounded below by the scrape interval plus the poll interval (verification: first incident ≈ 20 s after the outage began with a 5 s scrape and 15 s poll).
- Burn tiers need real coverage; a freshly started worker relies on `SLI_BELOW_OBJECTIVE` first.
- A resolved fingerprint reopens only on a later detection; flapping services therefore create a chain of linked incidents rather than one.
- Ordinary 4xx responses are good events by policy (see `telemetry-architecture.md`).
