# Auth template proof (SPE-47625)

`@swcstudio/auth` wired into the server template
(`apps/start-rsbuild`): `POST /api/sign-in` verifies credentials
and issues the session as an HttpOnly cookie; `GET /api/me` is the
protected route. The demo user is seeded from `DEMO_AUTH_EMAIL` /
`DEMO_AUTH_PASSWORD` (both set below); with them unset the routes
answer 503 — no credentials are baked into the template.

Proven over real HTTP against the production host (`server.ts`),
2026-12-11, under **Node 24.18.0** and **Deno 2.9.6**. Every
assertion passed on both runtimes; the transcripts are identical
in shape (timestamps and ids differ per run).

## Node (port 3411)

```
-- health: {"status":"ok","service":"katalyst-server-template",...}
-- me without cookie (expect 401): 401
-- sign-in wrong password (expect 401): 401
-- sign-in malformed body (expect 400): 400
-- sign-in correct: HTTP/1.1 200
-- cookie issued: katalyst_session=<uuid>... (HttpOnly: 1)
-- me with cookie (expect 200 + user): {"user":{"id":"...","email":"demo@katalyst.dev",...}}
-- me with tampered secret (expect 401): 401
-- me with forged session id (expect 401): 401
```

## Deno (port 3412)

```
-- health: {"status":"ok","service":"katalyst-server-template",...}
-- me without cookie (expect 401): 401
-- sign-in wrong password (expect 401): 401
-- sign-in malformed body (expect 400): 400
-- sign-in correct: HTTP/1.1 200 OK
-- cookie issued: katalyst_session=<uuid>... (HttpOnly: 1)
-- me with cookie (expect 200 + user): {"user":{"id":"...","email":"demo@katalyst.dev",...}}
-- me with tampered secret (expect 401): 401
-- me with forged session id (expect 401): 401
```

The package-level contract (sign-up/sign-in/expiry/revoke,
wrong-credential and tamper rejection, hash-at-rest shapes) is
proven by the `@swcstudio/auth` suite — 11 tests, including the
shared contract in `packages/auth/test/contract.ts`.
