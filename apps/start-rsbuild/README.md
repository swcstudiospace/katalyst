# @swcstudio/start-rsbuild — the Katalyst server template

The framework's server template: a standalone TanStack Start
application on the official Rsbuild path, productised in v0.4
Phase 1 (SPE-47622) from the proven v0.1 fallback. New server-backed
Katalyst apps start from this app's shape.

## Why standalone

Integrating `@tanstack/react-start` into EMP 4.0.1 was attempted
in v0.1 Phase 3 and **fails**: Start's Rsbuild integration needs an
environments model, a server-function compiler transform,
plugin-generated virtual modules and dev-server lifecycle hooks;
EMP's plugin surface is `{ name, rsConfig(store) }` over a single
web compilation. Evidence:
[`.planning/research/START-SPIKE.md`](../../.planning/research/START-SPIKE.md)
and the TanStack Start entry in
[`docs/DECISIONS.md`](../../docs/DECISIONS.md). Do not retry Start
inside EMP; this app is the server path.

## The pattern inventory

- **SSR + streaming** — file routes under `src/routes/`, code-based
  router (`src/router.tsx`), root document in
  `src/routes/__root.tsx`. Head meta comes from
  `@swcstudio/seo` (`buildMeta`), so SSR and client head output
  share one source.
- **Server functions** — `src/server-fns.ts`. `getServerMessage`
  is the plain shape; `submitPerson` is the validated shape: its
  input is checked against the shared Standard Schema
  (`src/person-schema.ts`, built on `@swcstudio/validation`) by
  Start's validator path before the handler runs.
- **API routes** — file routes with `server.handlers`
  (`src/routes/api/health.ts`): raw HTTP responses, no component.
  Health answers `200 {"status":"ok",…}` — the shape the
  framework's deployment targets expect.
- **Auth** — `@swcstudio/auth` wired in `src/auth.ts`:
  `POST /api/sign-in` validates the body against
  `src/auth-schema.ts`, verifies credentials and issues the
  session as an HttpOnly cookie; `GET /api/me` is the protected
  route (401 for every unauthenticated shape). The demo user is
  seeded from `DEMO_AUTH_EMAIL` / `DEMO_AUTH_PASSWORD` when both
  are set — a template ships no baked-in credentials, and with
  them unset the auth routes answer 503. Proof over HTTP under
  Node and Deno:
  [`.planning/research/AUTH-TEMPLATE-PROOF.md`](../../.planning/research/AUTH-TEMPLATE-PROOF.md).
- **Deployment targets** — `@swcstudio/deploy` generates this
  template's `vercel.json` (committed; a test in the deploy
  package asserts it equals the generator output) and states the
  build-output contracts for the node/deno/vercel/static targets.
- **Uploads / storage** — `@swcstudio/storage` wired in
  `src/storage.ts` (disk adapter, `UPLOAD_DIR`): `POST /api/upload`
  takes a multipart `file` field under a 1 MiB limit and a
  content-type allowlist (413 / 415 on violation), stores under a
  sanitised filename key in the signed-in user's namespace;
  `GET /api/upload?key=` downloads the caller's own objects as
  `application/octet-stream` attachments with `nosniff` — never the
  attacker-chosen stored content type. Both require a session
  (401 without, 503 when auth is not configured). With the
  in-memory auth stores, user ids change on restart, so earlier
  uploads are no longer reachable through the route. Proof over HTTP:
  [`.planning/research/STORAGE-TEMPLATE-PROOF.md`](../../.planning/research/STORAGE-TEMPLATE-PROOF.md).
- **Middleware composition** — `src/middleware.ts` defines a
  request middleware (request id, response-time header, one
  structured log line per request via `@swcstudio/observability`);
  `src/start.ts` composes it via `createStart({ requestMiddleware })`.
  Add app middleware to that array, outermost first.
- **Env contract** — `env.ts` declares the host env schema on
  `@swcstudio/validation/env`; `server.ts` validates it before the
  port binds, so a malformed env fails the boot with named keys.
  Extend the schema with the app's required keys.
- **Production host** — `server.ts` (srvx) + `host.ts`:
  traversal-safe static serving of the hashed client assets with
  immutable caching, SSR fallthrough, graceful drain on
  SIGINT/SIGTERM. Host-process files use explicit `.ts` import
  extensions (Node strip-types and Deno both require them there);
  bundled `src/` files do not.

## Run

```sh
pnpm --filter @swcstudio/start-rsbuild dev    # Rsbuild dev (SSR)
pnpm --filter @swcstudio/start-rsbuild build  # production build
pnpm --filter @swcstudio/start-rsbuild start  # node --experimental-strip-types server.ts
```

Under Deno (runtime of record): `deno run --allow-env --allow-read
--allow-net --allow-sys --allow-ffi server.ts` from this directory.

## Proof

The template is proven over real HTTP under Node **and** Deno —
SSR with the server function executed, `/api/health`, and the
`/person` page accepting a valid submission and rejecting an
invalid one with the schema's issues rendered. Transcript:
[`.planning/research/SERVER-TEMPLATE-PROOF.md`](../../.planning/research/SERVER-TEMPLATE-PROOF.md).

## Relationship to create-katalyst

`apps/example` is the client template the CLI distils today. This
app is the server template's source of truth in-repo; distilling a
`--server` scaffold option into create-katalyst is a later-phase
hook (recorded in `docs/DECISIONS.md`), not part of this app.
