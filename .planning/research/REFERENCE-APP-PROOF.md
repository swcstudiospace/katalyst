# Reference app proof (SPE-47633)

`apps/reference` (`@swcstudio/reference-app`) composes every
Phase 2 capability on the server template. Two proofs:

## 1. CI proof — `tests/http-proof.test.ts` (Node)

The test spawns the production host (`server.ts`) against the
built output with a scratch env (temp `REF_DB_PATH` /
`REF_UPLOAD_DIR`, demo user from env) and asserts the whole
composition over real HTTP:

- `GET /api/notes` anonymous → 401; `GET /notes` anonymous → the
  sign-in prompt, no note content
- sign-in wrong password → 401; correct → 200 + `katalyst_session`
  HttpOnly cookie
- `POST /api/notes` → 201; `GET /api/notes` → count 1 (cache-fronted),
  the note, the author
- `GET /api/outbox` → exactly one captured email: the
  `note-created` job's rendered template ("Your note was saved")
- `GET /notes` with the cookie → SSR HTML contains the note;
  without → it does not
- upload `ref.txt` → 201; download → byte-equal body
- `/api/greeting?locale=de-AT&name=Ada&count=2` → locale `de`,
  "Hallo Ada", "2 Notizen"; `en` + count 1 → "1 note"
- sign-out → the same cookie then gets 401

Result on the VPS (Node 24.18.0), 2026-12-11: **1 passed**.

## 2. Deno boot (manual, same day)

```
== reference app under Deno (port 3421) ==
-- health: {"status":"ok","service":"katalyst-server-template",...}
-- sign-in status: 200
-- greeting de: {"locale":"de","title":"Katalyst Referenz-App","greeting":"Hallo Ada","notes":"2 Notizen"}
```

The app boots under Deno 2.9.6 and serves the composed flows;
the CI gate remains the Node test above.

## Found en route

Composing the typed db layer in an app caught a latent type bug
in `@swcstudio/db`: `InsertOf` demanded every column (phantom
type params were structurally invisible). Fixed at the root in
`packages/db/src/schema.ts` (phantom `__flags` carrier) with its
own commit; db suites stayed green.
