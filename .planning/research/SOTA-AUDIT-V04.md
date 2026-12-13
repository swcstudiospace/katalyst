# Katalyst — SOTA Audit: v0.4 Full Stack (Phase 6, 2026-12-14)

Scope: the whole v0.4 programme diff — `5935634..76fa2e0` on `main`
(314 files, +20,513 / −4,263): Phase 1 foundation (PR #22, `c7f4dd8`),
Phase 2 full-stack capabilities (PR #27, `cd03f64`), Phase 3 scene
package + default page (PR #31, `f65f5ef`), Phase 4 marketing site
(PR #32, `5ead0b9`), Phase 5 GitBook migration (PR #33, `0d78e28`)
plus the planning close-out commits. New surface audited: packages
`auth`, `cache`, `db`, `deploy`, `email`, `i18n`, `jobs`,
`observability`, `scene`, `seo`, `storage`, `validation`; apps
`marketing` and `reference`; the `docs/` GitBook tree; `infra/gitbook`;
the create-katalyst template changes. Template for this audit: the
2026-12-11 v0.2/v0.3 audit (`SOTA-AUDIT-V02-V03.md`).

Tracking: Linear SPE-47619 (parent) with sub-issues SPE-47644 (this
audit) and SPE-47645 (records reconciliation) on project P-SPE-12.

## Merge gate (as it stands for the remediation PR)

`.github/workflows/` contains `ci.yml` (build matrix Node 22/24 +
scaffold-proof + no-js-guard + motion-engine-guard + docs-examples)
and `muse-review.yml` (three-bot hierarchy Muse > Qwen >
OpenRouter; this repo's `REVIEWER_REF` was re-synced to the
E2BIG-fixed driver `782a0c79` during Phase 3). Rule for the
remediation PR: all-green CI plus the review loop worked genuinely —
findings fixed at root or dispositioned in writing. No 5/5 is
claimed for any PR where the review did not produce one; the
driver-computed score's known defects (round-disposition /
stale-anchoring, proven from source on PR #31) are reported as
observed, not smoothed over.

## Battery on `76fa2e0` (before remediation)

Run uncached on the VPS as a systemd transient unit (the
cargo-freeze-guard freezes login-session cargo trees at the current
disk level), turbo as separate sequential invocations in CI form.

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | exit 0 |
| `turbo run build --force` | exit 0 |
| `turbo run lint --force` | exit 0 |
| `turbo run typecheck --force` | exit 0 |
| `turbo run test --force` | exit 0 |
| `pnpm docs:check` | exit 0 — 11 pages, 39 blocks, 35/35 verifiable verified |
| `biome check .` (root `pnpm check`) | **exit 1 — see SOTA-V04-04** |
| `scripts/check-no-js.sh` | exit 0 |
| `scripts/check-no-framer-motion.sh` | exit 0 |
| `cargo test --workspace` (packages/multithreading) | exit 0 |
| `cargo clippy --workspace --all-targets -- -D warnings` | exit 0 |
| `cargo fmt --check` | exit 0 |
| `apps/example`: `deno task build` | exit 0 |
| `pnpm --filter @swcstudio/create-katalyst test:scaffold` | exit 0 — SCAFFOLD PROOF PASSED |
| Browser proof (default / v03 / v03 SAB) | exit 0 |
| Browser proof (scene / marketing) | exit 0 |
| Browser proof (docs, against the live HonKit service) | exit 0 |

## Dimension verdicts (clean, evidence-based)

- **Type safety:** zero `: any` / `as any` / `<any>` / `@ts-ignore` /
  `@ts-expect-error` in the v0.4 hand-written sources; the only
  `@ts-nocheck` + `as any` occurrences are in generated
  `routeTree.gen.ts` files (same precedent as `apps/start-rsbuild`).
- **Security:** `auth` is exemplary — OWASP scrypt profile with
  parameters travelling with the hash, parameter-bounds checks
  before deriving, a dummy-hash verification on unknown emails so
  sign-in timing does not enumerate accounts, session secrets
  hashed at rest (SHA-256) and compared with `timingSafeEqual`.
  `storage` validates keys segment-by-segment and re-verifies the
  resolved path stays under the disk root; capability URLs are
  HMAC-signed and verified timing-safely. `db` is parameterised
  throughout (identifiers come only from typed schema definitions),
  and its migration runner checksums applied migrations and
  detects drift in both directions. `observability` redacts by
  key name at any depth, with planted-secret tests. Two genuine
  exceptions: SOTA-V04-01 and SOTA-V04-02.
- **Adapter / contract discipline:** every Phase 2 capability
  package is adapter-first with a shared contract suite
  (`test/contract.ts` pattern), and the package shape is uniform
  across all twelve new packages (rslib build, rstest, tsconfig,
  README, typed exports). `apps/reference` composes all ten
  capability packages through `workspace:*` dependencies.
- **Docs integrity:** `docs:check` verifies 35/35 verifiable code
  blocks against the GitBook tree; the Phase 5 parity checklist
  stands at 100% (11/11 pages). The self-hosted service
  (`infra/gitbook`, HonKit + Caddy, lockfile-frozen install) is
  healthy and serves all 11 pages.
- **Motion playbook:** three.js loads lazily, DPR is capped at 2,
  the scene renders nothing while hidden / off-screen / paused
  (HUD timer included, per SOTA-04 discipline), and the
  reduced-motion path paints one settled still. The framer-motion
  guard is green — Anime.js is the only motion engine. One
  exception: SOTA-V04-05.
- **Accessibility:** exactly one `<h1>` on each of the five
  marketing routes and on the example landing; images carry `alt`
  + dimensions; the scene HUD surfaces failures as honest status
  notes instead of silent degradation.
- **Claims:** marketing figures re-traced to the bench records in
  this audit — 16,000 shipped cubes and ≈2.5× pooled at the
  shipped count (`CUBE-FIELD-BENCH.md`), the 100,000 × 4 engine
  design point (`ENGINE-BENCH.md`) — and Phase 4's two CI guards
  pinning figures and surfaces are green.
- **Error handling:** the scene field's beat rollback is bitwise
  and regression-harnessed (the PR #31 F-series); the SMTP client
  destroys the socket on any session failure; `auth`'s
  `authenticate` returns a single `null` for every failure shape.
- **Conventions:** per-package Biome lint green; TS-only guard
  green; no tracked runtime artifacts (no `.swarm/`, no `dist/`,
  no `.env` in `git ls-files`); create-katalyst template parity
  holds (template `HomePage` uses `ShowcaseScene`; scaffold proof
  green). Two exceptions: SOTA-V04-03 and SOTA-V04-04.

## Findings register

### SOTA-V04-01 — low — FIX — `verifyPassword` can throw, against its documented never-throw contract

`packages/auth/src/passwords.ts` documents: "Any malformed stored
value … is a plain `false`, never a throw." Its parameter sanity
bounds accept up to `N = 2^20, r = 32`, but Node's scrypt default
`maxmem` (32 MiB) rejects such parameters: reproduced on the VPS
with `scrypt("pw", salt, 32, { N: 2**20, r: 32, p: 1 })` →
`ERR_CRYPTO_INVALID_SCRYPT_PARAMS` ("memory limit exceeded"),
thrown out of `scryptAsync` — so a crafted or corrupt stored
record inside the documented bounds makes `verifyPassword` throw
instead of returning `false`. The credential store is
operator-controlled, which caps the severity; the contract breach
is the defect. Fix: catch derivation failure and return `false`.
Regression test with a crafted in-bounds record.

### SOTA-V04-02 — low — FIX — SMTP transport interpolates envelope and header fields without CR/LF validation

`packages/email/src/smtp.ts`: `createSmtpTransport().send()` takes
a `ResolvedEmailMessage` and writes `MAIL FROM:<${message.from}>`,
`RCPT TO:<${recipient}>`, the `EHLO ${name}`, and — in
`buildPayload` — `From` / `To` / `Reply-To` plus arbitrary custom
headers (`${name}: ${value}`) with no CR/LF check anywhere. The
service layer (`sendEmail` in `index.ts`) validates addresses and
the subject is safe (non-printable-ASCII forces RFC 2047
base64), but the transport is exported for direct use and does not
re-validate: a `from` or a custom header value containing `\r\n`
injects SMTP commands or arbitrary message headers. Custom
headers are constrained only by `v.record(v.string(), v.string())`
in the schema. Fix at the transport (the last line of defence):
reject CR/LF in the EHLO name, envelope addresses, and every
header name/value before anything is written. Regression test
against the in-process SMTP double.

### SOTA-V04-03 — low — FIX — `packages/deploy` on-disk test depends on another package's build output with no declared task dependency

`packages/deploy/test/deploy.test.ts` ("the template build output
satisfies the node and vercel contracts on disk") reads
`apps/start-rsbuild/dist/` and comments that "turbo runs [the
template build] before this package's tests in the repo battery".
`turbo.json` declares only `"test": { "dependsOn": ["build"] }` —
the package's *own* build. Nothing orders
`@swcstudio/start-rsbuild#build` before `@swcstudio/deploy#test`,
so a filtered or differently scheduled `turbo run test` can run
the test before the output exists. This bit the programme twice
(Phase 4 close-out combined invocation; Phase 5 `--force` test
graph) and was worked around procedurally both times. Fix at the
root: a package-specific task in `turbo.json` —
`"@swcstudio/deploy#test"` depends on
`@swcstudio/start-rsbuild#build` as well as its own build.
Verified by deleting the template's `dist/` and running the
filtered test uncached.

### SOTA-V04-04 — low — FIX — the repo's own `pnpm check` is red on `main`

`biome check .` exits 1 on `76fa2e0`: 27 errors, every one a
**format** diagnostic — Markdown files (the whole `docs/`
GitBook tree, `README.md`, `.planning/` records), the JSON
files `docs/package.json` and `docs/book.json`, and one
browser-proof spec. No source file fails lint or format
(per-package lint is green). Cause: `biome.json` includes `**`,
so Biome's formatter gates prose line-wrapping — a standard no
programme document sets, no CI job enforces, and one that cannot
be satisfied for `.planning/` records without rewriting history
documents. The baseline predates v0.4 (2 files at Phase 1,
measured 5 on clean main) and grew with the docs migration.
Fix: scope the formatter off Markdown via a `biome.json`
`overrides` entry (`**/*.md` — prose is author-wrapped; Biome
remains the code formatter/linter) and format the three
non-Markdown files. `pnpm check` then exits 0. What remains is
diagnostics that do not fail the check: the SOTA-05 deprecation
info, and `useDomNodeTextContent` warnings on the browser-proof
specs' Playwright `innerText()` reads — accepted: `innerText`
(visible text) is the semantics the HUD assertions want, and the
rule's premise targets application code, not a proof harness.

### SOTA-V04-05 — low — FIX — paused scene + window resize leaves a blank canvas until resume (PR #31 F-31)

`packages/scene/src/ShowcaseScene.tsx`: the frame loop renders
nothing while paused (by design), and `scene.resize()` re-sizes
the WebGL renderer, which clears the drawing buffer
(`alpha: false`, `preserveDrawingBuffer` unset). The resize
handler repaints only on the reduced-motion path, so a paused
live scene resized by the user sits on the clear colour until
resume. Dispositioned as a known follow-up on PR #31; closed
here. Fix: in the resize handler, when paused (and not
reduced-motion), repaint the frozen frame once from the field's
current state. Proof: the scene browser suite gains a
pause → resize → canvas-not-blank assertion (emerald pixel
count in a canvas screenshot).

### SOTA-V04-06 — low — FIX — `ensureShowcasePool()` sits outside the beat rollback scope (PR #31 F-32)

`packages/scene/src/cubeField.ts` `runBeat()`: the snapshot,
impulse drain, impulse application, morph advance and steering
all happen **before** `const pool = ensureShowcasePool()`, and
the `try` wraps only `physicsIntegrate`. If pool acquisition
throws (factory failure on first use), the beat's inputs are
consumed and the field is left steered with its morph advanced —
exactly what the rollback discipline exists to prevent.
Dispositioned on PR #31 as unreachable through the package's own
registration in production; the discipline breach is still real.
Fix: acquire the pool inside the `try`, so acquisition failure
rolls back like integration failure. Regression test through
the multithreading factory seam (a factory that throws once):
the failed beat leaves the field bitwise untouched and the
retry applies its inputs exactly once.

### SOTA-V04-07 — low — FIX — scene browser proof's backend attribution rests partly on the HUD's `lastBackend` text (PR #31 F-30)

`tools/browser-proof/scene.spec.ts` `waitForPooledBeats` gates
on `scene-backend` text equalling `pool` — the field's
self-report of its last beat's backend — and separately asserts
the pool-stats element merely *contains* the word "submitted".
The stronger evidence is already on the page: the named pool's
own `submitted / completed` counters. Fix: parse the counters
and require `completed` to increase between two reads before
the pooled state is accepted, keeping the backend text as
corroboration. (The toggle and impulse assertions in the same
spec already rest on measured quantities and are unchanged.)

### SOTA-V04-08 — nit — ACCEPT-WITH-REASON (suppressed at the site) — `ColumnRef<T>`'s "unused" type parameter is a phantom

Root `biome check` warns `noUnusedVariables` on
`packages/db/src/schema.ts`: `interface ColumnRef<T>` never uses
`T` in its body. `T` is a phantom type parameter by design: it
carries the column's value type so the query builder infers it —
`eq<T>(ref: ColumnRef<T>, value: T)` typechecks the value
against the column (`table.c` is built as
`ColumnRef<ColumnValue<...>>` per column). Removing `T` would
silently degrade that inference across every condition helper.
Disposition: keep the parameter; a `biome-ignore` comment at the
declaration records why, so the warning does not train readers
to ignore the check.

### Carried disposition — SOTA-05 (v0.2/v0.3 audit) — ACCEPT-WITH-REASON, reaffirmed

`biome.json` still uses the deprecated `linter.rules.recommended`
field (info-level diagnostic; Biome pinned at 2.6.10; the check
exits 0 on it). The migration to `preset` belongs with the next
Biome major upgrade, not an audit drive-by. Unchanged from the
2026-12-11 disposition.

## Remediation

- One PR — `v0.4/phase-6-sota-fixes` — carries this register and
  the fixes for SOTA-V04-01…07, each as its own commit with its
  regression test or proof. Gate: all-green CI + the review loop
  worked genuinely; the PR is left open at its gate for Ove's
  merge ruling (no exception assumed).
- SOTA-V04-08 is ACCEPT-WITH-REASON, discharged by a
  `biome-ignore` comment at the site (rides the SOTA-V04-04
  commit). SOTA-05 stands as ACCEPT-WITH-REASON; no code change.

## Unverified

- Engine/scene rendering on real GPU hardware: all browser
  evidence is headless SwiftShader, as in every prior phase.
- Live Vercel deployment of `apps/marketing` (SPE-47639):
  blocked on the swcstudiospace team's billing state — Ove's
  action, outside this audit's power. The deploy surface itself
  is contract-tested (`packages/deploy`, VERCEL-PROOF).
- The GitHub social-preview upload is a repo-settings web
  action with no API route; the asset is committed
  (`packages/brand/social-preview.png`) and the upload remains
  an owner step.
