# Official scenario fixtures

Expected layout for deterministic replay (scenarios A–H):

```text
fixtures/
  official/
    A/
      requests.json
      requests.corrected.json   # preferred when present
      metrics.json
      logs.json
      traces.json
      changes.json
    B/ …
```

Compact JSON shape:

```json
{
  "fixtureVersion": "1.0",
  "scenarioCode": "A",
  "windowStart": "2026-01-01T00:00:00.000Z",
  "source": "FIXTURE",
  "columns": ["offset_ms", "service_id", "route", "outcome", "status_code", "attempt_number", "is_canary", "mesh_rejected", "on_edge_path", "latency_ms", "trace_id", "span_id", "request_key", "observation_key"],
  "rows": []
}
```

Timestamps are reconstructed as `windowStart + offset_ms` and stored in UTC.

## Theme map (conditions in fixture evidence — not hard-coded decisions)

| Code | Theme | Primary evidence artifacts |
|------|-------|----------------------------|
| A | Connection pool collapsed | `requests`, `logs`, `changes` (`max_connections`), `metrics` |
| B | Canary failing | `requests` + `requests.corrected` (canary vs stable flags) |
| C | Mesh shedding | `requests` (`mesh_rejected`), `logs` (rate_limit_shedding) |
| D | Retry amplification | `requests` (shared `request_key`, rising `attempt_number`) |
| E | One pod crashed | `requests` (`pod` column), `logs` |
| F | Recent human change | `requests`, `changes` (`principalType: HUMAN`) |
| G | Competing controllers | `requests`, `changes` (`controllerOwned` / GitOps owner) |
| H | Remediation failed | `requests` (persistent ERROR outcomes for post-action verify) |

**Status:** Synthetic official fixtures for A–H are present under `fixtures/official/`. They encode **conditions** for engines to evaluate. Scenario tests must assert on computed evidence fields, never on the scenario letter alone.

Replay missing codes still returns `FIXTURE_MISSING` without inventing outcomes.
