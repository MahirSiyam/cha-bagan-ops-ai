# R7 fault tests — OpenTelemetry collection

Controlled faults for the CHA-BAGAN OPS AI telemetry pipeline. These are **not**
product incidents; they exercise collection quality detection.

| Fault | How to inject | Expected platform behaviour |
|-------|---------------|-----------------------------|
| Broken `traceparent` | `POST /api/v1/telemetry/faults/broken-traceparent` (sim) or emitter mode | Correlation gap recorded; metrics/logs kept; no fabricated parent links |
| Split tail sampler | Run two collectors without trace-affine load balancing (see `split-sampler.md`) | Incomplete-trace quality event; surviving spans preserved |
| Dropped exemplars | Fault endpoint / fixture with metrics lacking expected exemplars | Exemplar gap event; series preserved; no invented trace IDs |
| Collector outage | `docker compose stop otel-collector` for ≥90s | DEGRADED mode; history readable; attribution gated; recovery reconciles without double-count |

## Trace-affine routing (correct configuration)

When scaling Collectors that use `tail_sampling`, route by **trace ID** so all
spans of a trace reach the same Collector instance. Without affinity, split
sampling produces incomplete traces that look like instrumentation bugs.

Correct pattern: load balancer hash on `trace_id` (or consistent hash of the
W3C `traceparent` trace-id field) to a sticky Collector replica.

## Live outage drill

```bash
docker compose up -d
# wait until GET http://127.0.0.1:13133/ is healthy
docker compose stop otel-collector
# wait ≥90s — dashboard must show DEGRADED + COLLECTOR UNAVAILABLE
docker compose start otel-collector
# wait for RECOVERING → NORMAL when freshness SLOs are met
```
