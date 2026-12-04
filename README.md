# CHA-BAGAN OPS AI

Evidence-based agentic incident investigation and remediation platform (AI Builders Hackathon 2026).

## Stack

- Frontend: React + Vite + Tailwind CSS (JSX in `.js` files)
- Backend: Node.js + Express.js (ES Modules)
- Data: Supabase PostgreSQL + Auth (`pg` driver)
- Validation: Zod (adapter / config edges)
- Tests: Vitest + Supertest
- Observability targets: OpenTelemetry, Prometheus, Loki, Tempo

## Quick start

```bash
npm install
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env

npm run dev:backend
npm run dev:frontend
```

- Frontend: http://localhost:5173
- Backend health: http://localhost:3001/api/health/live

## Scripts

| Script | Purpose |
|--------|---------|
| `npm run dev:backend` / `dev:frontend` | Local development |
| `npm start` | Production backend startup |
| `npm run build` | Build frontend (+ backend no-op) |
| `npm run lint` | Lint both packages |
| `npm test` | Run all package tests |
| `npm run test:architecture` | Dependency-boundary tests |

Optional dependencies: `docker compose up -d` for Postgres and observability sidecars.

## Architecture

See `.cursor/rules/architecture.mdc` and `docs/architecture-overview.md`.
Database/Auth setup and role matrix: `docs/database-and-auth.md`.

R1–R6 investigation engines are not fully implemented yet; this phase adds Postgres/`ops` repositories, Supabase Auth, and authenticated directory reads.
