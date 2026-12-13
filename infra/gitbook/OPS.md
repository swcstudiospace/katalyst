# Katalyst docs service — ops notes (SPE-47641)

## What this is

The Katalyst documentation, self-hosted on the VPS per Ove's
HITL ruling (v0.4 Phase 5). The content is the GitBook-format
markdown tree at `docs/` in this repo; the renderer is
**HonKit** (the maintained open-source fork of the GitBook
toolchain), pinned at 8.1.0 in both `docs/package.json` and the
`Dockerfile` here. The modern GitBook™ product's open-source
renderer was evaluated and rejected on evidence: it renders
already-published GitBook cloud sites and cannot ingest an
in-repo markdown tree — see the Phase 5 record in
`docs/DECISIONS.md`.

The service is a **replaceable rendering layer**. The tree is
the asset; this container is disposable.

## Where it runs

- VPS, Docker container `katalyst-gitbook`, bound to
  **http://127.0.0.1:4000** on the host (the estate pattern:
  localhost-bound, reached over Tailscale / SSH tunnel).
- The book is built at image-build time (`honkit build`) and
  served as static files by Caddy (`infra/gitbook/Caddyfile`
  maps extensionless GitBook URLs to the emitted `.html`).
- `restart: unless-stopped`; compose healthcheck polls `/`
  every 30s (`docker ps` shows the health state).

## Update routine (content or renderer)

```sh
cd ~/src/repos/React-Framework   # the VPS checkout of this repo
git pull                          # content lives on main
docker compose -f infra/gitbook/docker-compose.yml up -d --build
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/
```

## Patching ownership

Ours (the maintainers of this repo). Nothing auto-updates:

- HonKit: bump the exact pin in `docs/package.json`, refresh
  the lockfile (`pnpm install`), run `pnpm docs:check` and the
  repo battery, then rebuild the service as above. The image
  installs from the committed lockfile (`--frozen-lockfile`),
  so the service always runs the tree CI verified.
- Base images (`node:24-slim`, `caddy:2-alpine`): refreshed by
  any `--build` that pulls a newer tag; review the Caddyfile
  against Caddy release notes when the major line moves.

## Health / troubleshooting

- `docker ps --filter name=katalyst-gitbook` — status + health.
- `docker logs katalyst-gitbook` — Caddy access/error logs.
- Dead page but healthy container: the build baked stale
  content — rebuild (above). The image is the unit of update;
  there is no in-container content sync to debug.
- CI never depends on this service (standing rule): a red
  service is an ops issue, never a pipeline gate.

## Exit ramp

Repoint the same `docs/` tree at another renderer — the tree
is plain GitBook-format markdown (SUMMARY.md + book.json), so
any GitBook-compatible renderer, an Rspress-class tool, or a
GitBook SaaS import consumes it without a content migration.
