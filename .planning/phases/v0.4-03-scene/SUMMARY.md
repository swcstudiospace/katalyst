# v0.4 Phase 3 — Default Page & Scene Package (SPE-47616)

Status: **BUILT — PR #31 open, CI + review gate pending** (2026-12-11).
Branch `v0.4/phase-3-scene`. This summary will be corrected in place
when the gate resolves; Linear moves to Done only on merge.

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
- CI: pending at summary time.
- Review: pending at summary time. The E2BIG fallback fix has
  landed upstream; the Muse leg remains quota-exhausted until
  2026-12-14. Whichever leg produces a genuine score is followed
  to 5/5; if no leg runs, the phase stops unmerged and reports.
