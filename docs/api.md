# HTTP API

**Base URL:** `http://localhost:3001`  
**Auth:** `Authorization: Bearer <supabase_access_token>` on all `/api/*` except health and `/`.

## Public

| Method | Path |
|--------|------|
| GET | `/` |
| GET | `/api/health/live` |
| GET | `/api/health/ready` |

## Directory / overview / mesh

| Method | Path |
|--------|------|
| GET | `/api/directory/me` |
| GET | `/api/directory/services` |
| GET | `/api/directory/slo-configs?serviceId=` |
| GET | `/api/overview` |
| GET | `/api/mesh/topology` |

## Telemetry

| Method | Path | Body (demo) |
|--------|------|-------------|
| POST | `/api/telemetry/collect` | `{ "runId", "serviceId", "from", "to", "observations": [], "detect": true }` — stores observations, then **detects in the same call** (response adds `detection`, `detectedIncidents`) |
| POST | `/api/telemetry/replay` | `{ "scenarioCode": "A", "serviceId": "payments-api", "detect": true }` — `detect:false` skips auto-detection |
| GET | `/api/telemetry/runs/:runId/evidence` | |
| GET | `/api/telemetry/poll/status?runId=&limit=` | Autonomous poll worker status (read model, see below) |

### `GET /api/telemetry/poll/status`

Persisted state of the autonomous poll worker (`docs/poll-worker.md`). Always authenticated; no
secrets in the payload.

```json
{
  "worker":  { "enabled": true, "running": true, "mode": "live", "intervalMs": 15000, "queryWindowMs": 60000,
               "autoDetectionEnabled": true, "autoInvestigationEnabled": true, "runId": "…",
               "lastPollAt": "…", "lastSuccessfulPollAt": "…", "lastDetectionAt": "…", "nextPollAt": "…" },
  "sources": [ { "source": "PROMETHEUS", "status": "UP|DOWN|UNKNOWN", "lastCheckedAt": "…", "lastSuccessAt": "…",
                 "lastError": null, "consecutiveFailures": 0, "latencyMs": 12 }, { "source": "LOKI", … } ],
  "totals":  { "metricSeries": 0, "logEntries": 0, "observationsStored": 0, "observationsInsufficient": 0 },
  "services": [ { "serviceId": "payments-api", "status": "SUCCEEDED|DEGRADED|INSUFFICIENT_EVIDENCE|FAILED|RUNNING",
                  "detection": { "outcome": "EVALUATED|INSUFFICIENT_EVIDENCE|DISABLED", "signals": [], "incidentCreated": false },
                  "warnings": [], "error": null } ],
  "recentExecutions": [],
  "activeIncidents": []
}
```

`totals` cover the returned recent executions, not lifetime. When the worker is disabled,
`worker.enabled=false` and the dashboard says so instead of showing a healthy state.

## SLO

| Method | Path | Notes |
|--------|------|-------|
| POST | `/api/slo/evaluate-sli` | Requires window + objective + exclusionRules |
| POST | `/api/slo/evaluate-burn-rate` | Requires **ISO `evaluatedAt`** |
| POST | `/api/slo/error-budget` | Requires windowStart/End |
| POST | `/api/slo/detect-anomaly` | Requires evaluatedAt + windows |
| POST | `/api/slo/update-config` | Needs `UPDATE_SLO_CONFIGURATION` |
| GET | `/api/slo/evaluations?runId=` | Full list for the run (legacy) |
| GET | `/api/slo/evaluations?runId=&limit=&before=&serviceId=` | Keyset-paginated, newest first. Returns `{ runId, evaluations, nextCursor }`; pass `nextCursor` as `before` |

## Incidents

| Method | Path |
|--------|------|
| GET | `/api/incidents` |
| GET | `/api/incidents/:id/history` |
| GET | `/api/incidents/:id/detections?limit=` | Bucketed detections that confirmed the incident: signals, SLI evaluation id, evidence ids, the PromQL/LogQL used |
| GET | `/api/incidents/:id/audit` |
| POST | `/api/incidents/:id/investigate` |
| POST | `/api/incidents/:id/review-attribution` |
| POST | `/api/incidents/:id/blast-radius` |
| POST | `/api/incidents/:id/severity` |
| POST | `/api/incidents/:id/propose-remediation` |
| POST | `/api/incidents/:id/verify` |
| POST | `/api/incidents/:id/close` |
| POST | `/api/incidents/:id/reopen` |

## Remediation

| Method | Path | Authz notes |
|--------|------|-------------|
| POST | `/api/remediation/evaluate-safety` | Server resolves change/controller context |
| POST | `/api/remediation/approve` | `APPROVE_PLAN` |
| POST | `/api/remediation/reject` | `APPROVE_PLAN` |
| POST | `/api/remediation/edit-plan` | `APPROVE_PLAN` |
| POST | `/api/remediation/execute` | `EXECUTE_REMEDIATION`; digest + idempotency required |
| POST | `/api/remediation/replay-action` | `EXECUTE_REMEDIATION` |

Safety-critical fields (`controllerOwned`, `recentChanges`, `operatorAuthorized`) are **not accepted from clients** on evaluate/execute HTTP adapters.

## Login (not Express)

Supabase Auth:

`POST {SUPABASE_URL}/auth/v1/token?grant_type=password`  
Headers: `apikey: <publishable key>`, `Content-Type: application/json`  
Body: `{ "email", "password" }`
