# v0.4 Phase 3 — Default Page & Scene Package (SPE-47616)

Status: **BUILT — PR #31 open, CI green, review gate FAILED TO RUN
on every leg; NOT merged** (2026-12-11). Branch
`v0.4/phase-3-scene`. Linear stays In Progress; see the Gate
section for the leg-by-leg evidence.

## What shipped

- **SPE-47634 — cube-field bench** (`cf6762c` + addendum `cf02f72`).
  `.planning/research/CUBE-FIELD-BENCH.md`: the scene's workload
  shape (interleaved `physics.integrate` buffer through a pool vs
  the fallback) measured across 512–32,000 cubes × 1/2/4 steps on
  the shared VPS host (medians of 3 timed batches; both host-load
  runs recorded). **Decision: ship 16,000 cubes × 4 steps** — pooled
  (WASM) ≈1.1–1.7 ms vs fallback ≈2.7–4.0 ms per beat; low-power
  tier 4,000; max 32,000. Addendum: shipped-parameter series
  (gravity 0 / attractor 2.0) corroborates; a Marsaglia sampling
  bug (fuzzy ball to ≈1.41r instead of a shell) found and fixed in
  the bench generator and the scene's formations.
- **SPE-47635 — `@swcstudio/scene`** (`dce174c`). Entries: `.`
  (renderer-free core: `CubeField`, formations, telemetry), `./scene`
  (three.js rig), `./react` (`ShowcaseScene`). The v0.2 engine rig
  is the central object; the cube field's state is the interleaved
  physics buffer stepped through the named pool `showcase-field`
  by a coalescing scheduler (QueueFull = telemetry, never a
  freeze); one InstancedMesh renders the field. Formations
  (orbit → ring → grid → scatter) are steering targets morphed by
  an anime.js scroll-scrubbed timeline; click impulses enter
  through the pool clamped and NaN-safe. HUD reports backend,
  threads, ms/step, cube count, pool counters, formation; backend
  toggle pool ⇄ fallback. Five-rung ladder: worker pool →
  fallback honestly labelled (toggle disabled) → static no-WebGL
  hero → reduced-motion still frame → no-JS content. DPR: the
  shipped owner rule (fixed min(dpr, 2)); see DECISIONS.md.
  Parameterised (cube count, formations, overlay slot) for the
  Phase 4 marketing hero. Registered in create-katalyst's
  `FRAMEWORK_PACKAGES`.
- **SPE-47636 — default page + template parity** (`7c1d912`).
  `apps/example` landing rebuilt: hero (exactly one h1), the tall
  showcase stage with formation story captions, scroll-reveal
  sections (JS-armed only; no-JS and reduced-motion keep content),
  full-stack feature copy. The v0.2 in-app Engine is retired —
  `Engine.tsx`/`scene.ts` deleted in app and template;
  `particleField.ts` reduced to the SAB probe's design-point
  field. Template re-distilled in the same change; scaffold-proof
  expectations updated to the new surface.
- Format pass `aa5dfd1` (biome on the phase's files).

## Proofs (uncached, this branch)

- `pnpm install --frozen-lockfile` 0; `turbo build lint typecheck
  test --force` 0; `cargo test --workspace` (packages/multithreading)
  0; guards no-js / no-framer-motion 0; `deno task build` 0;
  scaffold proof 0; `docs:check` 0. Root `biome check` flags only
  the pre-existing baseline files (none from this phase).
- Browser proofs (tools/browser-proof): default suite 0, v03 suite
  0 (Engine tests retired with their surface; SAB unchanged), and
  the new **scene suite** 0 — pooled backend verifiably engaged
  (HUD `pool` + pool counters), toggle measurably changes step
  time (receipt medians: pool 41.3 ms vs fallback 21.6 ms in the
  SwiftShader harness — the pool figure is round-trip latency
  through a software-rendering-saturated event loop; kernel-time
  evidence is the bench), formations orbit → ring → scatter under
  scroll, zero console errors.

## Artefacts

- Screenshots (owner checkpoint): `tools/browser-proof/artifacts/`
  — `scene-desktop-hero.png`, `scene-desktop-stage.png`,
  `scene-mobile.png`, plus `scene-receipt.json` (medians, counts,
  user agent). Copies also live in the goal workspace
  (`~/workspace/goals/katalyst-v0-4-0-full-stack-programme/files/`).

## Gate

- PR: https://github.com/swcstudiospace/katalyst/pull/31
- CI: **all green** on head `3b57c73` (run 48755047286: build 22,
  build 24, docs-examples, scaffold-proof, no-js-guard,
  motion-engine-guard — all success).
- Review: **no leg ran — no score exists.** Run 48755047311
  (2026-12-11T09:33Z), verbatim from the workflow log:
  `muse-ci: round 1: no score (failed)` — "all hierarchy review
  legs failed: muse: …error 429 …: Subscription quota exhausted.
  Your usage window resets at 2026-12-14T00:00:00Z.
  (rate_limit_error); qwen: qwen review failed: exit 127 E2BIG:
  argument list too long, posix_spawn 'qwen'; openrouter: omp
  openrouter review failed: exit 127 E2BIG: argument list too
  long, posix_spawn 'omp'".
- Root cause for the fallback legs on THIS repo: the workflow
  pins `REVIEWER_REF bb56c78633a01644139acb6a8936b4e8aa3afff9`,
  which predates the upstream E2BIG fix (ultrathink PR #504 +
  .github PR #41, merged 2026-12-11, driver `782a0c79`). Repos
  whose pins were re-synced got genuine fallback-leg scores the
  same day; this repo's re-sync had not landed. The fix is a pin
  bump in `.github/workflows/muse-review.yml` (or the pending
  re-sync), not a change to this phase's code.
- Per the phase brief, the PR is **not merged** and no owner
  exception is assumed. Next step is the owner's call: re-sync
  the reviewer pin and re-run the gate, wait for the Muse leg's
  2026-12-14 quota reset, or grant a documented exception.
