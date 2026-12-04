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
| POST | `/api/telemetry/collect` | `{ "runId", "serviceId", "from", "to", "observations": [] }` |
| POST | `/api/telemetry/replay` | `{ "scenarioCode": "A", "serviceId": "payments-api" }` |
| GET | `/api/telemetry/runs/:runId/evidence` | |

## SLO

| Method | Path | Notes |
|--------|------|-------|
| POST | `/api/slo/evaluate-sli` | Requires window + objective + exclusionRules |
| POST | `/api/slo/evaluate-burn-rate` | Requires **ISO `evaluatedAt`** |
| POST | `/api/slo/error-budget` | Requires windowStart/End |
| POST | `/api/slo/detect-anomaly` | Requires evaluatedAt + windows |
| POST | `/api/slo/update-config` | Needs `UPDATE_SLO_CONFIGURATION` |
| GET | `/api/slo/evaluations?runId=` | |

## Incidents

| Method | Path |
|--------|------|
| GET | `/api/incidents` |
| GET | `/api/incidents/:id/history` |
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
