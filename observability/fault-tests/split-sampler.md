# Fault 2 — Split tail sampler

## Broken setup (do not use in production demos as "healthy")

```text
Client ──▶ LB (round-robin) ──▶ Collector A (tail_sampling)
                             └▶ Collector B (tail_sampling)
```

Spans of one trace land on different Collectors. Each instance decides
independently → incomplete traces in Tempo.

## Corrected setup

```text
Client ──▶ LB (hash(trace_id)) ──▶ Collector replica (sticky)
```

Demonstrate by comparing:

1. Synthetic traces with known span counts under round-robin → quality event
   `SPLIT_SAMPLER_SUSPECTED` when completeness < expected.
2. Same traces under trace-affine routing → complete traces, no sampler fault.

Incomplete traces alone do **not** prove a sampler fault (exporters can drop
spans). The platform records a *suspected* sampling fault only when the
synthetic harness advertises expected span counts and Collector signals match.
