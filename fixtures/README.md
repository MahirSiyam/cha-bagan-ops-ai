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

**Status:** Official fixture files are **not present** in this repository yet.
The replay engine reports missing paths and does not invent scenario outcomes.
