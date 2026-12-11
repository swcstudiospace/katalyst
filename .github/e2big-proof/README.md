# E2BIG fallback proof (P-SPE-21, SPE-47511)

Designated proof PRs for the E2BIG spawn-crash fix
(swcstudiospace/ultrathink PR #504, driver branch `fix/e2big-payload-delivery`).

- This PR's caller pins `REVIEWER_REF` to the fixed driver head
  `441f537b7c1473edda1e9ea08654f5f505299bab`.
- `payload-fixture.txt` makes the diff exceed MAX_ARG_STRLEN (131,072
  bytes) — the size class that crashed both fallback legs on PR #22.
- Expected: the Muse leg fails with its genuine 429 (subscription quota
  exhausted until 2026-12-14), the hierarchy advances, and the **OpenRouter via Omp**
  leg — payload now delivered on stdin — posts the review.
- A sibling PR (`proof/e2big-openrouter`) runs the same setup with the
  Qwen credentials step unbound, so the hierarchy falls through to the
  **OpenRouter via Omp** leg (payload delivered as an @file).

These PRs are proof vehicles; their content is inert and removable.
