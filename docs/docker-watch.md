# Docker Compose Watch — auto rebuild / sync

When backend or frontend code changes, Compose Watch updates the running containers.

| Change | Action |
|--------|--------|
| `backend/src/**`, `backend/scripts/**` | **sync** → `/app/backend/...` → `node --watch` reloads |
| `frontend/src/**`, Vite/Tailwind config | **sync** → `/app/frontend/...` → Vite HMR |
| Root / workspace `package.json`, root `package-lock.json`, `Dockerfile.dev` | **rebuild** image |

Images build from the **repo root** (npm workspaces). The **root** `package-lock.json` is authoritative.

If `npm ci` fails again after dependency edits, refresh the lockfile:

```bash
npm install
```

## Commands

```bash
# Observability + app, then watch for code changes
npm run docker:watch

# One-shot rebuild of app images
npm run docker:rebuild

# Stop everything
npm run docker:down
```

Equivalent:

```bash
docker compose up -d --build
docker compose watch
```

Requires Docker Compose **v2.22+** (`docker compose watch`).

## Notes

- App services use `Dockerfile.dev` (not the production `Dockerfile`).
- `backend/.env` is loaded via `env_file`; secrets stay out of the image.
- Inside Compose, Prometheus/Loki/Tempo URLs point at service names (`prometheus:9090`, etc.).
- Host-local `npm run dev` is unchanged — use Compose Watch only when you want containerized auto-reload.
