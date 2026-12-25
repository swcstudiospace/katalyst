# @swcstudio/reference-app

The v0.4 reference application (SPE-47633): every Phase 2
full-stack capability composed in one app on the server template,
proving they work together — not just in isolation. The recipes
in `docs/full-stack.md` (Full-Stack Capabilities) are written around this
code.

## What it composes

| Capability            | Package              | Where                                                                       |
| --------------------- | -------------------- | --------------------------------------------------------------------------- |
| Auth & sessions       | `@swcstudio/auth`    | `src/services.ts`, `/api/sign-in`, `/api/sign-out`, protected `/notes`      |
| Database & migrations | `@swcstudio/db`      | `notes` table via the typed layer; migration `0001` applied at boot         |
| Storage               | `@swcstudio/storage` | `/api/upload` (disk; session, per-user keys, limits + allowlist)            |
| Email                 | `@swcstudio/email`   | `note-created` template via the capture transport; inspect at `/api/outbox` |
| Jobs                  | `@swcstudio/jobs`    | `note-created` job enqueued on note creation; its handler sends the email   |
| Cache                 | `@swcstudio/cache`   | note count via `getOrSet` (5s TTL, `notes` tag, invalidated on write)       |
| i18n                  | `@swcstudio/i18n`    | `/api/greeting` — en + de catalogues, negotiation, plurals                  |

## Run it

```sh
DEMO_AUTH_EMAIL=demo@example.com DEMO_AUTH_PASSWORD=<redacted> pnpm --filter @swcstudio/reference-app start
```

The demo user exists only when both env vars are set — no
baked-in credentials; without them the sign-in route answers 503.
State lives in `.data/reference.db`, `.data/reference-jobs.db`
(the job queue, kept beside the database) and `.uploads/`
(override with `REF_DB_PATH` / `REF_UPLOAD_DIR`); all are runtime
data, gitignored.

## Proof

`tests/http-proof.test.ts` boots the production host against the
built output and exercises the whole composition over HTTP:
sign-in (401 wrong / 200 right), note creation → job → captured
email in the outbox, the cache-backed count, the protected SSR
page (notes render for the session holder, never anonymously),
a storage round-trip, both locales, and sign-out revocation.
Transcripts: `.planning/research/REFERENCE-APP-PROOF.md`.
