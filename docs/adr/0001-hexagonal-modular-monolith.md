# ADR 0001 — Hexagonal modular monolith

## Status

Accepted

## Context

The hackathon product must keep AI proposals separate from authoritative compute, remain testable without live infra, and stay extensible toward R7–R17 without rewriting the core.

## Decision

Implement a single deployable backend as a **hexagonal modular monolith**:

- `domain/` — pure engines/policies
- `application/` — use cases + ports
- `interfaces/` — HTTP / workers (driving)
- `infrastructure/` — PG, telemetry, LLM, resilience (driven)
- `bootstrap/container.js` — sole composition root

Frontend is a separate Vite app that talks only to Express + Supabase Auth.

## Consequences

- Architecture tests can fail forbidden imports.
- Trade-off: some worker placement and HTTP Zod coverage remain incomplete.
- R7–R17 can add adapters/ports without claiming ES/CQRS prematurely.
