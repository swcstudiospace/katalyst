# Full-Stack Inventory — v0.4.0

The capability inventory for the v0.4.0 Full Stack milestone
(SPE-47620, Phase 1 of SPE-47614). Every capability a web app or
website needs is dispositioned exactly once under Ove's ruling:
**everything ships as framework code** — where a capability is not
yet covered, it is adopted from the ecosystem or built thin as a
`@swcstudio/*` package with a CI-provable design (an adapter
interface, an embedded/test adapter, and a contract-test suite the
adapters must pass). Recipes document shipped code only; nothing
in this inventory is a recipe-only capability.

Dispositions:

- **ALREADY_COVERED** — shipped framework code or an adopted
  ecosystem package wired into the apps, with the proving suite
  named.
- **ADOPT** — ecosystem package chosen this phase, with the
  evidence for the choice.
- **BUILD_THIN** — small framework package built this phase.
- **PHASE_2** — framework code scheduled in Phase 2
  (SPE-47625–47633), each with its CI-provable design sketch here.

## Already covered

| Capability                  | Disposition                         | Evidence                                                                                                                                    |
| --------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Multithreaded compute       | ALREADY_COVERED                     | `@swcstudio/multithreading` (native/WASM/fallback pool, named pools) + `@swcstudio/react` bindings; contract + parity suites, browser proof |
| Data fetching / async state | ALREADY_COVERED                     | TanStack Query 5.108.6 via `@swcstudio/react` (`useKatalystQuery` ties query cache keys to pool payloads); example app suite                |
| Routing (client)            | ALREADY_COVERED                     | TanStack Router 1.171.0 in `apps/example` and the server template (file routes, loaders)                                                    |
| Tables                      | ALREADY_COVERED                     | TanStack Table 9.3.1 adopted in `apps/example` (suite adoption, v0.1)                                                                       |
| Virtualised lists           | ALREADY_COVERED                     | TanStack Virtual 3.14.32 adopted in `apps/example`                                                                                          |
| Forms                       | ALREADY_COVERED                     | TanStack Form 1.33.6 in `apps/example`, now validated through `@swcstudio/validation` (below)                                               |
| Animation                   | ALREADY_COVERED                     | Anime.js motion engine (`apps/example/src/motion`), CI-guarded against framer-motion                                                        |
| 3D / showcase engine        | ALREADY_COVERED                     | Three.js engine in `apps/example` over the physics pool; browser proof                                                                      |
| Styling                     | ALREADY_COVERED                     | Tailwind in the apps; `@swcstudio/ui` + `@swcstudio/brand` (Anybody wordmark system)                                                        |
| AI features                 | ALREADY_COVERED                     | `@swcstudio/ai` (org AI SDK wrapper)                                                                                                        |
| Scaffolding                 | ALREADY_COVERED                     | `@swcstudio/create-katalyst` CLI; scaffold-proof CI job builds a generated app end to end                                                   |
| Build / bundling            | ALREADY_COVERED                     | EMP/Rspack module federation; CI guards against Vite and hand-written JS                                                                    |
| Docs site                   | ALREADY_COVERED                     | GitBook content tree at `docs/` (migrated from Rspress in Phase 5, SPE-47642); measured manifest in `docs/DOCS-MANIFEST.md` (SPE-47624); self-hosted HonKit service (SPE-47641) |

## Adopted this phase

| Capability                                       | Disposition                                                                               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Validation                                       | ADOPT — **Valibot 1.6.0** behind `@swcstudio/validation`                                  | Spike on the plan's four criteria (`.planning/research/VALIDATOR-SPIKE.md`): Standard Schema tie, TanStack Form tie, Deno behaviour tie (identical verdicts + issue paths under Node 24 and Deno 2.9.6), bundle decisive — 3,984 B min / 1,560 B gzip vs Zod's 81,779 / 23,471. The package surface speaks Standard Schema types only, so the implementation can be swapped without consumer changes. Cross-runtime contract tests: rstest + a Deno leg over one canonical case file (SPE-47621) |
| Server layer (SSR, server functions, API routes) | ADOPT — **TanStack Start 1.170.1 on Rsbuild**, productised in-repo as the server template | `apps/start-rsbuild` is the template: SSR + streaming, a schema-validated server function, an API route, request middleware composition, boot-time env contract. Proven over real HTTP under Node AND Deno (`.planning/research/SERVER-TEMPLATE-PROOF.md`, SPE-47622). TanStack Start inside EMP is proven impossible (v0.1 START-SPIKE) and is not retried                                                                                                                                      |

## Built thin this phase

| Capability                | Package                                     | Proof                                                                                                                                                                                  |
| ------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SEO / meta                | `@swcstudio/seo` (SPE-47623)                | One descriptor source renders the client head (TanStack `head()`) and the SSR string; a parity test round-trips the string through a DOM and demands identical tags                    |
| Env configuration         | `@swcstudio/validation` `./env` (SPE-47623) | `defineEnv` returns frozen typed config or an `EnvConfigError` carrying issue paths/messages only — a planted-secret test proves values never appear in errors                         |
| Logging + error reporting | `@swcstudio/observability` (SPE-47623)      | Structured logger + `reportError` hook; zero-config no-op-safe (including a throwing sink and circular context); deep redaction of secret-pattern keys proven by a planted-secret test |

## Phase 2 — framework code, CI-provable by design (SPE-47625–47633) — SHIPPED 2026-12-11

Each capability ships as a `@swcstudio/*` package with the same
shape: a small core interface, at least one embedded/test adapter
that runs in CI with no external service, and a contract-test
suite every adapter must pass. Real-service adapters implement
the same interface and are exercised by the same suite wherever
CI can host them.

| Issue     | Capability              | Design sketch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SPE-47625 | Auth                    | `@swcstudio/auth`: session + token-verification interfaces; embedded adapter = in-memory session store + test token issuer; contract tests cover sign-in/out, expiry, and guard behaviour on the server template. Provider adapters (OIDC/OAuth) implement the same interface **Shipped:** `AuthService` over CredentialStore/SessionStore interfaces, in-memory embedded stores, scrypt hashes, opaque tokens hashed at rest; 11 contract tests; template integration proven over HTTP under Node AND Deno. |
| SPE-47626 | Database / ORM          | Adoption spike (Drizzle vs Prisma) on the validator-spike pattern, then `@swcstudio/db`: embedded adapter = in-memory SQLite; migrations runner proven against test migrations in CI; contract tests run the same queries against every adapter **Shipped:** SQLite via `node:sqlite` (the spike's deciding criterion was the two-runtime constraint — see DECISIONS.md for the rejected Drizzle/Prisma/libsql), typed layer + checksummed migration runner; 12 contract tests + Deno leg.                   |
| SPE-47627 | Storage                 | `@swcstudio/storage`: object-store interface (put/get/delete/list, signed-URL hook); embedded adapters = in-memory + local disk; one contract suite against all adapters; S3-compatible adapter behind the same interface **Shipped:** one `StorageAdapter`, in-memory + sandboxed-disk adapters, HMAC capability URLs; 18 contract tests incl. the traversal set; template upload proven over HTTP.                                                                                                         |
| SPE-47628 | Email                   | `@swcstudio/email`: transport interface + template rendering; embedded adapter = capture transport recording messages in memory; tests assert rendered output and capture contents; SMTP/provider adapters behind the interface **Shipped:** validated `Mailer` + schema-checked templates, capture transport, and a real SMTP client transport proven against an in-process SMTP double; 8 tests.                                                                                                           |
| SPE-47629 | Jobs / background work  | `@swcstudio/jobs`: queue + scheduler interfaces; embedded adapter = in-process queue with a deterministic test clock; contract tests cover enqueue/run, cron parsing, retry/backoff **Shipped:** in-process queue (delays, exponential backoff, dead-letter, graceful close, injectable clock) + 5-field cron parser/scheduler; 17 tests.                                                                                                                                                                    |
| SPE-47630 | Caching                 | `@swcstudio/cache`: KV interface with TTL; embedded adapter = in-memory with a test clock; contract tests cover set/get/expire/invalidate; Redis adapter behind the same interface **Shipped:** in-memory adapter with stated LRU eviction, lazy clock-driven TTL, tag invalidation, `getOrSet` read-through; 7 contract tests.                                                                                                                                                                              |
| SPE-47631 | i18n                    | `@swcstudio/i18n`: typed message catalogs, locale fallback + pluralisation rules under unit test; extraction proven against the example app **Shipped:** typed catalogues, exact → language-only → fallback negotiation, Intl number/date/plural formatting, dev-loud/prod-graceful missing keys, React binding at `./react`; 9 tests.                                                                                                                                                                       |
| SPE-47632 | Deployment targets      | The server template gains target configs (Node, Deno, Vercel) generated from one source; CI builds and boots the template per target, extending the SERVER-TEMPLATE-PROOF pattern **Shipped:** `@swcstudio/deploy` — node/deno/vercel/static target specs generating their files + build-output contracts; the template's committed `vercel.json` is asserted byte-equal to generator output; 7 tests. (Per-target boot proofs live with the template/reference proofs; live deploys remain Phase 4.)        |
| SPE-47633 | Recipes + reference app | A reference app composing auth + db + storage + email + jobs + cache + i18n on the server template, boot-proven in CI; recipes document only this shipped code **Shipped:** `apps/reference` composing all seven capabilities, boot-proven over HTTP in CI (Node) and manually under Deno; recipes in `docs/full-stack.md`, all examples typechecked by docs:check.                                                                                                                                |

## Explicitly not adopted

| Candidate                            | Why not                                                                                                                                                        |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js / a second meta-framework    | The Start-on-Rsbuild template is the proven server path; a second framework splits the surface                                                                 |
| Vite anywhere in the toolchain       | Standing rule; no workspace package depends on Vite — the only vite-named lockfile entry is the transitive `vitefu` utility; EMP/Rspack is the only bundler    |
| framer-motion                        | Standing rule (Anime.js is the motion engine); CI guard                                                                                                        |
| A hand-rolled ORM or validator       | Ecosystem wins on evidence (validator spike); ORM gets the same spike treatment in Phase 2                                                                     |
| Zod as the validation implementation | Lost the bundle criterion by ~20× with the other three criteria tied (spike note); remains reachable behind the Standard Schema surface if a consumer needs it |
