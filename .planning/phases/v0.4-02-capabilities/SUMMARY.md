# v0.4 Phase 2 — Full-Stack Capabilities: SUMMARY

**Linear:** SPE-47615 (subs SPE-47625–47633) · **Branch:**
`v0.4/phase-2-capabilities` · **Executed:** 2026-12-11

Every capability shipped as framework code under Ove's locked
ruling — adapter-first (framework-owned interface + embedded
adapter exercised in CI + a shared contract suite), no
recipe-only substitutions. One commit per plan:

| Commit    | Plan                    | Outcome                                                                                                                                                                                     |
| --------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0ecfc55` | STATE carry-forward     | Phase 1 recorded as merged `c7f4dd8` (PR #22, owner exception); Phase 2 marked in progress                                                                                                  |
| `48b7439` | SPE-47625 auth          | `@swcstudio/auth`: CredentialStore/SessionStore, scrypt hashes, opaque tokens hashed at rest, 11 tests; template sign-in + protected route proven over HTTP under Node AND Deno             |
| `31d6e77` | SPE-47626 db            | `@swcstudio/db`: SQLite via `node:sqlite`, typed schema/query layer, checksummed migrations; 12 tests + Deno leg; Drizzle/Prisma/libsql rejected on the two-runtime evidence (DECISIONS.md) |
| `ddb066a` | SPE-47627 storage       | `@swcstudio/storage`: memory + sandboxed-disk adapters, HMAC capability URLs, 18 tests; template upload proven over HTTP (201/413/415/404/400)                                              |
| `1dee55d` | SPE-47628 email         | `@swcstudio/email`: validated mailer + schema-checked templates, capture transport, real SMTP client proven against an in-process SMTP double; 8 tests                                      |
| `72d8e34` | SPE-47629 jobs          | `@swcstudio/jobs`: in-process queue (delay/backoff/DLQ/graceful close, injectable clock) + 5-field cron; 17 tests                                                                           |
| `d6bed59` | SPE-47630 cache         | `@swcstudio/cache`: LRU eviction, lazy TTL, tag invalidation, `getOrSet`; 7 contract tests                                                                                                  |
| `16c1ca5` | SPE-47631 i18n          | `@swcstudio/i18n`: typed catalogues, negotiation + fallback, Intl formatting/plurals, React binding; 9 tests                                                                                |
| `f311992` | SPE-47632 deploy        | `@swcstudio/deploy`: node/deno/vercel/static target specs + output contracts; template `vercel.json` asserted byte-equal to generator output; 7 tests                                       |
| `7e204a5` | db fix (from SPE-47633) | `InsertOf` phantom-flag fix — see defects below                                                                                                                                             |
| `4564083` | SPE-47633 reference app | `apps/reference` composing all seven capabilities, HTTP-proof test in CI (Node) + Deno boot; recipes in `apps/docs/docs/full-stack.md` (docs:check 35/35)                                   |

## Defects found and fixed at root during the phase

- **`@swcstudio/db` `InsertOf` demanded every column** — the
  `ColumnBuilder` flag params were phantom, so insert-optionality
  never discriminated. The package's own suites missed it (its
  tsconfig excludes its tests; no typed insert was typechecked
  against an omitted column until the reference app composed
  one). Fixed with a phantom `__flags` carrier; suites green.
- **SMTP client leaked its socket on a failed session** — a 550
  left the peer waiting and hung shutdown for the full timeout;
  failed sessions now destroy the socket (test time 10s → 282ms).
- **SMTP payloads kept LF line endings** — bodies are now
  CRLF-normalised before dot-stuffing, as the wire requires.
- **i18n instance was a class** — private fields break under the
  idiomatic `const { t } = useI18n()` destructure; the core is a
  closure object now, pinned by the binding test.
- **Docs harness resolution** — the docs-examples tsconfig maps
  documented packages via `paths`; the Phase 2 packages were
  added following that convention (the harness's failure output
  initially surfaced only one block at a time).

## Phase exit

The full battery (install frozen, turbo build/lint/typecheck/test
--force, cargo test, guards, deno builds, scaffold proof, browser
proof, docs:check) runs on the branch pre-PR; the PR number,
review-gate outcome and merge details are recorded on SPE-47615
and in `.planning/STATE.md` once the gate resolves.
