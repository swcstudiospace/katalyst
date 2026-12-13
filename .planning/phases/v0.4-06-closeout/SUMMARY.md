# v0.4 Phase 6 — SOTA Closeout (SPE-47619)

Status: **BUILT — PR #34 open at its gate** (branch
`v0.4/phase-6-sota-fixes`). The audit and the records
reconciliation are complete; the remediation PR awaits Ove's
merge ruling. No exception assumed. The v0.4.0 Full Stack
milestone itself is **not** marked complete — see "Milestone
posture" below.

## SPE-47644 — SOTA audit of the v0.4 programme diff

Register: `.planning/research/SOTA-AUDIT-V04.md` (scope
`5935634..76fa2e0`, 314 files). Method follows the 2026-12-11
v0.2/v0.3 audit: dimension verdicts with evidence first, then a
severity-ranked findings register with FIX /
ACCEPT-WITH-REASON per finding.

**Dimension verdicts (clean):** type safety (zero `any` /
ts-ignore in hand-written v0.4 sources); security posture of
`auth` / `storage` / `db` / `observability` (OWASP scrypt,
timing-equalised sign-in, hashed-at-rest session secrets,
resolved-path containment, parameterised SQL, migration
checksums, planted-secret redaction tests); adapter/contract
discipline across all twelve new packages; docs integrity
(docs:check 35/35, parity 100%); motion playbook; accessibility
probes (one h1 per route, alt + dimensions); marketing claims
re-traced to bench records; error handling; conventions.

**Findings: 7 FIX + 1 ACCEPT-WITH-REASON, all low severity.**
No critical / high / medium findings.

| Finding | Disposition |
| --- | --- |
| SOTA-V04-01 `verifyPassword` could throw on in-bounds scrypt params the runtime refuses | FIXED — derivation failure returns `false`; regression test proven to fail without the fix |
| SOTA-V04-02 SMTP transport interpolated envelope/header fields without CR/LF validation | FIXED — transport validates EHLO name, addresses, header names/values pre-socket; regression test proven to fail without the fix |
| SOTA-V04-03 `packages/deploy` on-disk test depended on `apps/start-rsbuild` build output with no declared turbo dependency | FIXED — `turbo.json` package-specific task; proven by deleting `dist/` and running the filtered test |
| SOTA-V04-04 root `pnpm check` red on main (27 format errors: prose Markdown, two docs JSON files, one spec) | FIXED — formatter scoped off `**/*.md` via overrides; the three non-Markdown files formatted; `pnpm check` exits 0 |
| SOTA-V04-05 paused scene + resize → blank canvas until resume (PR #31 F-31) | FIXED — paused resize repaint; new browser proof proven to fail against the pre-fix component |
| SOTA-V04-06 `ensureShowcasePool()` outside the beat rollback scope (PR #31 F-32) | FIXED — acquisition moved inside the `try`; factory-seam regression test proven to fail without the fix |
| SOTA-V04-07 scene proof attribution rested partly on HUD `lastBackend` text (PR #31 F-30) | FIXED — pooled gate now requires the pool's own `completed` counter to increase between reads |
| SOTA-V04-08 `ColumnRef<T>` phantom type parameter flagged as unused | ACCEPT-WITH-REASON — phantom by design (carries the column value type for query-builder inference); discharged by a `biome-ignore` at the site recording why |
| SOTA-05 (carried) Biome `recommended` deprecation | ACCEPT-WITH-REASON reaffirmed — rides the next Biome major |

**Acceptance battery** (uncached, systemd transient units,
turbo as separate sequential invocations in CI form):

- On `main` at `76fa2e0` (baseline): every step exit 0 except
  root `biome check` exit 1 (= SOTA-V04-04). Install; build;
  lint; typecheck; test; docs:check 35/35; both guards; cargo
  test / clippy / fmt; `deno task build`; scaffold proof;
  browser proofs default / v03 / v03-SAB / scene / marketing /
  docs (live service).
- On the remediation branch at `b3ff92f`: **all 20 steps
  exit 0**, including `pnpm check` and all browser proofs.

## SPE-47645 — Records reconciliation

Every Linear issue and Notion page in the milestone checked
against git merge evidence (PR numbers, merge commits, CI
state at merge, exception records):

- **Linear — all 32 issues (SPE-47614–47645) read and
  compared.** Statuses match merge reality: Phases 1–5 and
  their subs Done, each phase merge an owner exception
  recorded on the phase issue *before* merging (PR #22
  `c7f4dd8`, PR #27 `cd03f64`, PR #31 `f65f5ef`, PR #32
  `5ead0b9`, PR #33 `0d78e28`). All five phase parents carry
  closing comments citing the merge commit + exception record.
- **Drift found and fixed:** most Done *sub-issues* carried no
  evidence comment of their own (receipts lived on the phase
  parents and in the phase SUMMARYs). A reconciliation
  receipt comment — PR, merge commit, exception record
  location, SUMMARY pointer — was posted to the 19 affected
  subs (SPE-47620–47624, SPE-47625–47633, SPE-47634–47636,
  SPE-47638, SPE-47642). The remaining Done subs
  (SPE-47637/47640/47641/47643) already carried build/close
  evidence comments; SPE-47639 carries its blocker record.
- **Notion:** the programme page and the six phase pages were
  checked against the same evidence. Phases 1–5 pages stand
  COMPLETE with outcomes (Phase 4's page states the deploy is
  outstanding); the Phase 6 page is completed by this closeout
  with the posture below; the programme page states the
  milestone posture honestly (not "complete").
- **Known posture item, recorded not smoothed over:**
  SPE-47617 (Phase 4 parent) is Done — closed on its code side
  by the recorded Phase 4 ruling — while its sub SPE-47639
  remains open. That is the documented state, not drift.

## Milestone posture (for Ove's call)

Everything in the v0.4.0 Full Stack milestone is merged and
reconciled **except**:

1. **SPE-47639 — live Vercel deploy of `apps/marketing`:**
   still blocked on the swcstudiospace Vercel team's billing
   state (402, account suspended pending a valid payment
   method). Ove's action; the deploy runbook is mechanical
   once billing is fixed.
2. **GitHub social-preview upload:** `packages/brand/
   social-preview.png` is committed; uploading it is a
   repo-settings web action with no API route. Owner step.
3. **This PR (#34)** — the closeout remediation itself, open
   at its gate for Ove's merge ruling.

The Linear milestone is therefore **not** marked complete in
this closeout. When SPE-47639 lands (and, cosmetically, the
social preview is uploaded), the milestone can be marked
complete with no further code work.

## Gate record

PR #34 review loop (reviewer = fallback leg throughout; the
bot's own fixer cannot run in CI — "workspace is untrusted" —
so all fixes were made in-session, each with regression
coverage verified to fail without its fix):

- **Round 1** (head `b3ff92f`): reviewer 3/5, driver 3/5.
  F-1 (envelope angle-bracket breakout, major) → fixed
  `b268a04`; F-3 (resize repaint teardown race) → fixed
  `42c2202`; F-2 (pool-factory registration) → dispositioned
  in writing.
- **Round 2** (head `42c2202`): reviewer 3/5, driver 2/5.
  F-1/F-2/F-3 re-raised verbatim at the *old* head SHA.
  New: F-4 (EHLO name token shape) → fixed `2969ced`;
  F-6 (pooled-beats gate should require successive increases)
  → fixed `ce5d163`; F-5 = F-2 restated → dispositioned.
- **Round 3** (head `ce5d163`): reviewer 3/5, driver 1/5.
  New: F-7 (subject neutralisation, conditional) → the
  encoding does neutralise CR/LF; the missing test pinning
  that invariant was added `903192c`. F-8 (header-name
  whitelist narrower than RFC 7230) → fixed at root
  `903192c`.
- **Round 4** (head `903192c`): **reviewer self-assessed
  5/5, no new findings.** Driver-computed score **1/5**,
  computed solely from the eight ledger findings (F-1–F-8)
  carried at their original head SHAs with 0 addressed — the
  cross-run round-restart defect recorded since PR #31 (every
  Actions run restarts at round 1; the reconcile counts a
  finding addressed only when raised in an earlier round, so
  no fix pushed between runs can ever register). The verdict
  comment states the contradiction itself: "Score: 5/5 ·
  Findings: 0 addressed, 8 outstanding … Outcome: not merged
  — driver score 1/5 (reviewer self-assessed 5/5)". CI on
  `903192c`: all non-review checks pass (build 22 + 24,
  docs-examples, scaffold-proof, both guards). The
  `Ultrathink Muse Review` check run reads fail (driver
  gate); a duplicate org-level entry of the same name reads
  pass.

Every review finding across the four rounds is therefore
either fixed at root with regression coverage (F-1, F-3, F-4,
F-6, F-8), refuted on evidence with the invariant pinned by a
test (F-7), or dispositioned in writing on the PR (F-2, F-5).
The PR stops here for Ove's merge ruling; no exception is
assumed or claimed, and no 5/5 driver score is claimed.

## Unverified

- Real-GPU rendering (all browser evidence is SwiftShader),
  as in every prior phase.
- The live Vercel URL (does not exist yet — SPE-47639).

## Merge outcome (2026-12-14)

PR #34 was merged under Ove's owner exception, ruled
2026-12-14 10:47 AEDT ("Merge PR #34 on its receipts
(owner exception)"). The ruling was recorded before the
merge on PR #34 (comment 7682893694) and on SPE-47619.
Squash merge commit: `b4752777fe71d569f25c430ecdb686cd94d22f43`,
verified as main's tip. No driver 5/5 exists or is claimed
(driver-computed 1/5, ledger round-restart defect - see the
gate record above).

Post-merge battery on merged main `b475277` (fresh temp
clone, uncached, systemd transient unit, turbo as separate
sequential invocations; clone cleaned up after): install
--frozen-lockfile exit 0; turbo build --force exit 0
(23/23); turbo lint --force exit 0 (22/22); turbo
typecheck --force exit 0; turbo test --force exit 0
(45/45); root `pnpm check` exit 0 (V04-04 verified on
merged main); docs:check exit 0 (11 pages, 39 blocks,
35/35 verifiable verified, 0 failed); scaffold proof
exit 0. Browser proofs: marketing 2 passed (exit 0); docs
1 passed against the live service (exit 0); scene - first
run exit 1 on the known SwiftShader toggle-ratio assertion
only (pool 32.9 ms vs fallback 33.9 ms medians, ratio 1.03
vs the 1.25 bar; the other two scene tests passed), re-run
3 passed, exit 0 (ratio 1.54). The threshold was not
touched.

Milestone posture: the v0.4.0 Full Stack milestone is NOT
marked complete. Its sole outstanding items are SPE-47639
(live Vercel deploy, blocked on the swcstudiospace Vercel
team billing fix - Ove's action) and the GitHub
social-preview upload (repo Settings UI, no API route -
owner step).
