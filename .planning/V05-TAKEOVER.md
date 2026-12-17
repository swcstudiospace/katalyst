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

## Addendum - 2026-12-17: PR #36 merged under fresh owner exception

Owner ruling (Ove, 2026-12-17 09:34 AEDT, verbatim): "Run the
independent review pass on #36, then merge on receipts under a
fresh exception." Executed the same morning:

- Reopen + rebase: GitHub refused to reopen the PR while its
  head branch had been force-pushed (REST 422); the branch was
  reset to the recorded head e97d482, force-pushed, the PR
  reopened, then reset to the rebased head and force-pushed
  while open. Rebase onto d941514 + 00ee070 was clean - zero
  conflicts, 12 commits replayed. Pre-existing Omp-era review
  threads on #36: none (no reviews, no inline threads; only
  the owner's serialisation comment) - the register below is
  the first findings disposition on record for this PR.
- Independent review pass (coordinator full-diff pass plus
  independent subagent reviewers: an auth-security reviewer
  for packages/auth, and jobs/app reviewers for
  packages/jobs + apps/start-rsbuild). Register posted as PR
  comment 7789681664. 16 findings dispositioned BEFORE the
  merge: 15 fixed at root with regression tests, 1 contested
  and accepted with reason (A-9, rate-limiter LRU-eviction
  default - documented trade-off, secure mode enabled in the
  app template for session keys), 0 undispositioned. The two
  High findings were in the SQLite persistent queue: cron
  firing not atomic across processes (fixed 7fa0584: whole
  firing pass in one BEGIN IMMEDIATE) and delete-on-claim
  silently losing jobs whose outcome was never recorded
  (fixed cf48f75: claim is now a 30s lease, row deleted only
  when its outcome is recorded). Both regression tests were
  verified to fail on the unfixed code. Auth hardening in
  afc804f: OIDC nonce support, typ check, https-only issuer/
  jwks (localhost excepted), required iat, static error
  messages + token size bound, CSRF 16-char secret minimum,
  RBAC fail-closed on unregistered resource types, principal
  roles copied, plus ES256/HS256 and tamper-path test pins.
  Format + tracked-scratch cleanup in 94d86b8.
- Final head cf48f75. Local battery (separate sequential
  turbo invocations, systemd unit): build 0, lint 0,
  typecheck 0, test 0 (@swcstudio/auth 49/49,
  @swcstudio/jobs 36/36). CI run 49933049836: all 6 checks
  SUCCESS. Open review threads: 0 (GraphQL). PR state
  MERGEABLE / CLEAN.
- Fresh exception recorded BEFORE merging: PR comment
  7789696083 and Linear SPE-51172 comment
  2287db54-ac8c-4890-8a9e-f6580f5c4ef8 (ruling verbatim,
  register link, receipts, explicit no-5/5; scope = PR #36
  only). MERGED: squash commit
  29524fb (2026-12-16T23:52:48Z). Receipt comments: merge
  7789740179, post-merge battery 7790435645.
- Post-merge battery on merged main (29524fb, systemd units
  katalyst-v05-pm36 / -pm36b / -react-rerun): install 0,
  build 0, lint 0, typecheck 0, docs:check 0 (35/35),
  scaffold proof 0. Test leg: cached run exit 0; forced
  uncached run exit 1 with ONE failure -
  @swcstudio/react tests/multithreading.test.tsx (Suspense
  error-boundary case timed out waiting for a WASM kernel
  failure to surface). Assessed as a pre-existing timing
  flake, same family as the pool.test.ts:124 flake recorded
  for PR #35: the merge diff touches 0 files in
  packages/react and packages/multithreading, CI ran this
  suite green on the code-identical branch tree, and
  isolated reruns on identical merged-main code went
  1 fail / 1 pass. Recorded, not fixed forward.
- Late-arriving reviewer reports (owed a follow-up pass):
  the full written reports of the jobs/app reviewers reached
  the coordinator only after the merge executed (runtime
  delivery delay; their High findings HAD arrived in time
  and are B-1/B-2 above). The full reports contain further
  Medium/Low findings that were NOT dispositioned in the
  pre-merge register and are NOT fixed. They are recorded
  here so nothing is silently dropped; a follow-up
  disposition pass (fix-forward PR) is owed, at Ove's
  direction: (1) cron leap-day poison pill - nextCronTime's
  366-day search throws no_next_time inside the firing
  transaction, so after a Feb-29 schedule fires, every
  drain throws and timer mode swallows it silently;
  schedule() itself throws for a Feb-29 expression created
  >366 days before a leap day. (2) #execute conflates
  outcome-recording errors with handler failure (success
  DELETE + completed counter in one try; a counter throw
  retries/dead-letters a succeeded job). (3) enqueue()
  throws synchronously on #insertJob DB errors instead of
  rejecting. (4) EnqueueOptions unvalidated (NaN/0/negative
  maxAttempts, backoffMs, delayMs; NaN run_at binds NULL).
  (5) schedule() not idempotent - duplicate schedule rows
  accumulate across restarts (coordinator note: both
  adapters' contracts allow duplicate names; persistence
  makes it cumulative). (6) A throwing onDeadLetter
  callback breaks the drain. (7) In-process schedule()
  lacks the persistent adapter's queue_closed check.
  (8) Timer mode swallows pump-level errors with no signal.
  (9) close() never releases the SQLite handle (only
  dispose() does). (10) No indexes on jobs/schedules and
  no prepared-statement reuse. (11) Idle pumps take
  BEGIN IMMEDIATE write transactions every tick.
  (12) PRAGMA synchronous never set (WAL NORMAL durability
  caveat vs the header's framing). (13) Success outcome
  not atomic (DELETE + counter separate) and stats()
  double-counts a leased in-flight job. (14) Cron DOM/DOW:
  */1 counts as restricted, misfiring the OR rule.
  (15) Cron parseField accepts a leading-dash field (-5
  parses as range 0-5). (16) The shared jobs contract
  suite never runs against the persistent adapter.
  (17) security.ts reads process.env directly with silent
  coercions, bypassing the validated env contract; module
  imports evaluate before loadServerEnv() runs.
  (18) CSRF_SECRET optional in production (per-boot random
  fallback, warn only). (19) No security response headers
  (CSP/HSTS/nosniff/frame/Referrer-Policy) anywhere in the
  app template. (20) authenticatedSessionKey() swallows
  auth-store errors silently. (21) csrfSessionKey and
  csrfChallengeApplies are exported but unused/dead.
  (22) The anonymous-global limiter caps ALL callers
  including authenticated ones (one reviewer read this as
  intended ceiling behaviour - contested between
  reviewers). (23) Rate limiting matches only the /api/
  prefix; exact /api and server-function POSTs are
  unthrottled. (24) Middleware behaviour (minting rules,
  429 path, ordering, env schema) is untested.
  (25) Three biome noNonNullAssertion warnings in
  security.ts/middleware.ts. (26) security.ts header
  comment contradicts the XFF implementation (leftmost vs
  rightmost). (27) env PORT validation accepts 0 and
  >65535.
- The Muse Review workflow remains disabled_manually;
  the machinery defect is unchanged (P-SPE-21). PR #37
  (SPE-51173) remains closed and is NOT covered by this
  exception - it needs its own ruling or the machinery
  fix. stash@{0} untouched.

## Addendum - 2026-12-17: fix-forward pass on the 27 findings (Stage 1)

Owner ruling (Ove, 2026-12-17 11:34 AEDT, verbatim): "Commission
the fix-forward pass on the 27 findings now, then #37 on the same
pattern." Tracked as Linear SPE-51263. The register above is now
CLOSED: 27 findings - 26 fixed at root with regression tests,
1 accepted-with-reason, 0 undispositioned. Split into two PRs on
the register's natural seam (jobs vs app template):

- PR #38 (jobs, findings 1-16), squash 5e4778f. 15 fixed at root;
  finding 2 also dispositioned not-applicable for the in-process
  adapter with evidence (its completed counter is a plain number
  increment that cannot throw); finding 12 (PRAGMA synchronous)
  fixed and verified by inspection (per-connection, not
  behaviourally observable - stated plainly). 18 new regression
  tests verified to FAIL on the unfixed code (rstest exit 1) and
  pass fixed (jobs 61/61). Fixes: cron leap-cycle search window
  (leap-day poison pill), */1 restriction + leading-dash cron
  parsing, enqueue option validation, idempotent schedule(),
  outcome-recording isolation + atomic success outcome,
  onDeadLetter isolation, timer onError signal, close() releases
  the SQLite handle, indexes + prepared-statement cache,
  idle-pump read probes, PRAGMA synchronous=FULL, stats()
  in-flight exclusion, contract suite now runs against the
  persistent adapter. CI run 49947880468: all 6 checks SUCCESS.
- PR #39 (app template, findings 17-27), squash c760389. 10
  fixed at root with regression tests (behavioural fixes carry
  fail-without-fix evidence); finding 22 accepted-with-reason
  (the anonymous-global rate-limit ceiling over all callers is
  deliberate - it prevents minting many sessions to multiply
  budget - now pinned by a test). Fixes: security.ts consumes
  the validated env contract (synchronous loader, same schema),
  production boot fails closed without CSRF_SECRET, PORT
  range-validated 1-65535, security response headers on all
  responses incl. 403/429 and static assets, rate limiting
  widened to exact /api and server-function POSTs, dead exports
  removed, middleware behaviour under test. CI run 49947891803:
  all 6 checks SUCCESS.
- Ruling recorded on each PR BEFORE merging (comments 7791298816
  / 7791299835), with the explicit note that no 5/5 is claimed -
  no driver verdict exists (machinery defect, P-SPE-21).
- Post-merge battery on merged main (c760389, systemd unit
  kat-stage1-battery2, sequential): install 0, build 0, lint 0,
  typecheck 0, test 1, docs:check 2, scaffold 0 (proof passed).
  The test leg's sole failure was @swcstudio/auth
  test/passwords.test.ts (scrypt round-trip took 31.4s under
  estate load average ~97; turbo SIGINT-cancelled sibling
  tasks). Isolated rerun (unit kat-rerun1): auth 49/49 exit 0.
  The docs:check exit 2 ("package types not built") was a
  cascade of the failed test leg; rerun after build: exit 0
  (35/35 verified). Both recorded as load/cascade artefacts,
  not merge defects; neither PR touches @swcstudio/auth
  password code (PR #39 touches the app template only).
- One process note: an executor stopped mid-run on a security
  notice flagging the core-js postinstall during pnpm install.
  Coordinator ruling on verified evidence: core-js@3.51.0 is
  pinned in this repo's own committed pnpm-lock.yaml (transitive
  via @rsbuild/core), the install had already completed exit 0,
  and installing/building this repo is the commissioned task.
  The run resumed with a fresh executor carrying the settled
  design; no work was lost.
- Stage 2 (PR #37 on the #36 pattern) follows in the same run.
  The Muse Review workflow remains disabled_manually.
  stash@{0} untouched.

## Close-out addendum - 2026-12-17: PR #37 merged; v0.5.0 programme COMPLETE

Stage 2 of Ove's 11:34 AEDT ruling, executed after Stage 1:

- Reopen + rebase: PR #37 review threads verified 0
  (GraphQL; no bot-era threads existed). Branch reset to
  the recorded GitHub head e1465723 (local a9fcc8c + two bot
  round-1 fix commits), PR reopened, rebase onto main
  6e28f88 clean - zero conflicts, 15 commits replayed.
- Independent review pass with the HARD COMPLETENESS
  CHECKPOINT: Reviewer A (scene.ts), Reviewer B
  (ShowcaseScene.tsx + integration) and the coordinator
  pass were ALL in hand before any fix work. Register (PR
  comment 7792660749): 1 High, 7 Medium, 15 Low. The High
  (B-1): the v0.5 DOM labels + reticle shipped with no CSS
  in any consumer and label text was never rendered as
  text - the headline features were broken everywhere.
- Dispositions (PR comment 7793596998): 22 of 23 fixed at
  root (commits 5bfe1c5, 08bccc7, 04269b3, 291359f),
  including B-1 (real text content + the missing CSS added
  identically to example, marketing and the create-katalyst
  template; labels proven rendering text in a Chromium
  snapshot from the browser-proof run - the suite itself
  times out at the pre-existing pooled-beat gate on this
  steal-starved host, recorded as environmental); B-10
  accepted-with-reason (centre Impulse button documented
  as the keyboard equivalent); coverage debt dispositioned
  with reasons (no DOM test env in packages/scene; no
  renderer injection seam). 0 undispositioned.
- Fresh exception recorded BEFORE merging: PR comment
  7793761559 + SPE-51173 comment 124e6496 (ruling verbatim,
  register + disposition links, CI state, machinery note,
  explicit no-5/5, scope #37 only). CI run 49964977961 on
  final head 291359f: all 6 checks SUCCESS; MERGEABLE /
  CLEAN; open threads 0. MERGED: squash commit
  8c95424046b2793ca9c3967d95263a5816ae62b0. Receipt
  comment 7793790158.
- Post-merge battery on merged main (8c95424, systemd unit
  kat-stage2-battery, sequential): install 0, build 0,
  lint 0, typecheck 0, test 1, docs:check 0 (35/35),
  scaffold 0. The test leg's sole failure is the known
  pre-existing @swcstudio/react multithreading.test.tsx
  Suspense error-boundary timeout. Assessment per the
  standing rule, strengthened after two isolated reruns on
  merged main also failed it: the merge diff touches 0
  files in packages/react / packages/multithreading (git
  diff 6e28f88..8c95424 on those paths is empty - the code
  under test is byte-identical), the same test passes
  15/15 on pre-#37 main (6e28f88, scratch worktree, unit
  kat-pre37, exit 0), it passed in CI on the PR head, and
  it flaked identically in the PR #36 post-merge battery.
  Verdict: pre-existing timing flake under estate load
  (load average ~98 at assessment), NOT a #37 regression.
  Recorded, not fixed forward.

PROGRAMME CLOSE-OUT: the v0.5.0 takeover is complete.
Takeover basis: Omp session 01a27d76 died on a proven 429
(2026-12-17 03:32 AEDT); Muse continued on Ove's
evidenced-binding authorisation (receipt on file). Merges:
PR #35 d941514 (owner exception, 08:15 ruling), PR #36
29524fb (fresh exception after independent review pass,
09:34 ruling), fix-forward PRs #38 5e4778f + #39 c760389
and PR #37 8c95424 (11:34 ruling). No 5/5 is claimed for
any v0.5 merge: the Muse Review machinery cannot produce
a terminal verdict (bot App pushes cascade-cancel the
in-flight run; Checks API is App-only) - the defect
belongs to P-SPE-21 and the workflow remains
disabled_manually. STASH DISPOSITION: stash@{0}, the dead
session's 55-file safety copy of the pre-existing dirty
tree, is LEFT INTACT as the safety copy - reported, not
dropped, not applied. Remaining, Ove's alone and outside
this milestone: SPE-47639 (Vercel deploy, blocked on
swcstudiospace billing) and the GitHub social-preview
upload.
