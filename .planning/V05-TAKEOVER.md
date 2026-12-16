# v0.5.0 Takeover Record

## Stopping point

Omp session 01a27d76 (Merge Muse-reviewed code to main via PR)
died on a proven 429 rate limit at 03:32:39 AEDT 2026-12-17,
seconds after the CI for PR #35 went all-pass. Its todo
PR 35 fix-and-merge path stood at 5 of 6; the remaining item
was: Merge only if driver score 5/5 and no open threads. The
dead session terminal is untouched.

## Authorisation

Realm binding pre-flight for this checkout FAILed on one check
only: the labelled MCP probe outcome came back None. The
sandbox is active (fail-closed), the muse-ssh recipe is
installed, 36 attaches are evidenced, and daemon tool calls
were attributed during the probe window. Receipt:
~/workspace/programmes/sota-realm-bound/evidence/katalyst-takeover-binding-receipt.json
Ove ruled the binding evidenced and authorised continuation on
it (2026-12-17 03:56 AEDT).

## Programme shape

- PR #35 (feat/v05-data-adapters): Postgres, S3, Redis
  production adapters. Open; at its gate.
- PR #36 (feat/v05-server-adapters): server adapters. Closed
  unmerged for serialisation; reopens after #35.
- PR #37 (feat/v05-engine-scene): Engine scene. Closed
  unmerged for serialisation; reopens after #36.
- stash@{0} (55 files) is the safety copy of the pre-existing
  dirty tree the PRs were built from. Leave intact; disposition
  reported at close-out.

## Gate state at this record (2026-12-17)

- No review verdict existed on the head of PR #35 because the
  Muse Review workflow was disabled_manually; re-enabled.
- F-5 (SAVEPOINT identifier finding, packages/db) resolved on
  evidence: savepointName validates a safe-integer id and
  whitelists the composed identifier; identifiers cannot be
  bind parameters. False positive; thread resolved with line
  evidence. Zero open review threads.
- The Actions fix loop self-cancels: bot fix pushes (App token)
  trigger a competing pull_request run in the same concurrency
  group (cancel-in-progress), so no run survives to post a
  terminal verdict. Bot generations also repeatedly broke
  lint/typecheck/tests without running local gates; repaired
  in-session (aa2f7fe, bcef1cc, 6caec43), each verified
  lint/typecheck/test exit 0 on the affected packages.
- Current move: run the identical pinned driver (782a0c79)
  locally on this host, where the driver adopts the enrolled
  token of the PR author from the host store by design, with
  the Actions review workflow disabled so no relay can cancel
  it. CI stays enabled; the gate still requires fresh green
  checks on the final head, driver 5/5, and no open threads.


## Gate stop - 2026-12-17 (later the same day)

PR #35 is STOPPED at its gate. No merge; no exception sought or
granted. The gate condition (driver 5/5 + green CI + no open
threads) cannot be satisfied because the review machinery, as
configured, cannot produce a terminal verdict:

- The driver pushes fixes as the Muse Reviewer GitHub App;
  App-token pushes trigger new pull_request runs, and the
  workflow concurrency group (cancel-in-progress) cancels the
  running review before it posts its verdict. About 16
  consecutive runs cancelled, including a dispatched run on the
  coordinator-repaired head 6caec43: the bot pushed 6064bdc
  mid-run and the run was cancelled.
- The pinned driver (782a0c79) run locally on this host fails
  at verdict posting: the Checks API requires GitHub App
  authentication (HTTP 403); the App private key exists only
  as an Actions secret.
- Bot fix generations repeatedly break gates they never run
  locally (CI failures on 3230cbc, c6dfa50, 6d7b0c1, 6064bdc).
  The coordinator repaired three generations (aa2f7fe, bcef1cc,
  6caec43), each verified lint/typecheck/test exit 0 on the
  affected packages including the Deno contract leg.

State at stop: PR #35 OPEN/MERGEABLE at head 6064bdc, CI red
on the build (24) leg, zero open review threads, on-record
driver score still the stale round-1 0/5. The Muse Review
workflow has been disabled again by the coordinator to halt
unattended review-token burn with no verdict path. The fix
belongs to the review machinery (P-SPE-21): trigger scoping
or push identity for App pushes, verdict posting independent
of fix pushes, or cross-run round persistence. PRs #36 and
#37 stay closed pending #35, per the serialisation plan.
Linear record: SPE-51171.

## Addendum - 2026-12-17: PR #35 merged under owner exception

Owner ruling (Ove, 2026-12-17 08:15 AEDT, verbatim): "Repair
the CI break, then merge #35 on receipts under my owner
exception." Executed the same morning:

- The branch had advanced past the gate-stop head: the relay
  review run left in flight (49901244375) pushed five more bot
  generations (6064bdc..ddb2309) and a sixth (f9690bc) before
  it was cancelled by the coordinator. Every bot head failed
  CI the same way.
- CI root cause: the bot fix generations never ran the
  formatter. Biome format errors in packages/storage (s3.ts,
  s3.test.ts), packages/cache (redis.ts) and packages/db
  (postgres.ts, postgres.test.ts) failed the CI lint step
  (run 49906170720 on ddb2309: build (22) FAILURE, build (24)
  cancelled by fail-fast).
- Fix commit ee5daee on head f9690bc: formatting only
  (whitespace-insensitive diff = line-wrap changes, zero
  semantic change) plus removal of the tracked
  .muse-review-artifacts/ scratch files the bot re-created
  (its .gitignore entry kept). Local battery on the three
  affected packages, separate sequential turbo invocations:
  build/lint/typecheck/test all exit 0 (storage 41, cache 69,
  db 54 rstest + Deno contract leg PASS).
- CI on final head ee5daee: run 49908310914 - all 6 checks
  SUCCESS (build (22), build (24), scaffold-proof, no-js-guard,
  motion-engine-guard, docs-examples). Open review threads
  re-verified: 0.
- Exception recorded BEFORE merging: PR comment 7786379075
  and Linear SPE-51171 comment d48dd0ec (ruling verbatim,
  gate state, findings disposition, explicit no-5/5).
- MERGED: squash commit d9415144c7770a4ddb792512cd56187eefcc907c
  (2026-12-16T21:30:08Z). Receipt comment on the PR: 7786760116.
- Post-merge battery on merged main (d941514, uncached,
  systemd unit katalyst-v05-postmerge-battery): install 0,
  build 0, lint 0, typecheck 0, test 1, docs:check 0,
  scaffold proof 0. The test leg's sole failure is a
  pre-existing timing flake in @swcstudio/multithreading
  (test/pool.test.ts:124 - final progress fraction 0.9508...
  instead of exactly 1 under full-suite parallel load). The
  package is untouched by PR #35 (0 files in d941514; last
  change f65f5ef, v0.4 Phase 3) and passed 15/15 in two
  isolated reruns on merged main. Recorded as a defect note,
  not fixed forward in this run.
- The Muse Review workflow remains disabled; the machinery
  defect is unchanged and still belongs to P-SPE-21. PRs #36
  and #37 remain closed with NO owner exception. stash@{0}
  untouched.
