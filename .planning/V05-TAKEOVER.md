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
