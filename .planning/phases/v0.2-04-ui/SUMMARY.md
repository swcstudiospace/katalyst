# Phase 4 (v0.2) — @swcstudio/ui component layer: Summary

Linear: SPE-46336 (phase), SPE-46338 / 46339 / 46340 (plans).
Branch: `v0.2/phase-4-ui`. Status: **COMPLETE** (2026-12-10),
pending the PR merge gate (Muse Review 5/5 + green CI).

## Outcome

`@swcstudio/ui` ships 13 copy-in ports — 7 MagicUI, 6 Aceternity —
all ported from framer-motion to Anime.js, palette-remapped to the
shared brand tokens, with a provenance + exclusion ledger. The
showcase composes three of them (Spotlight hero, Marquee
highlights, Bento feature grid), distilled into the
create-katalyst template with extended scaffold assertions. The
framer-motion exclusion is enforced by a CI grep guard.

This branch also carries the Phase 5 docs-content expansion
(7 guides, green Rspress build with dead-anchor check) and the
Phase 6 TS-only code work (server.ts conversion, start-spike
deletion, no-JS CI guard) — file-disjoint from the ui wave.

## Per-plan evidence

### SPE-46338 — Curated MagicUI subset

- `packages/ui/src/magic/`: marquee, meteors, bento-grid,
  animated-shiny-text, aurora-text (pure-CSS ports) + border-beam
  (single looping anime rotation) + typing (stagger rise).
  Transform/opacity-only motion; reduced-motion + no-JS fallbacks;
  deterministic (no hydration-mismatch offsets).

### SPE-46339 — Curated Aceternity subset

- `packages/ui/src/aceternity/`: infinite-cards (timer loop),
  text-generate + typewriter (word rise), tracing-beam (scroll
  reveal), spotlight (pointer), tabs (FLIP pill morph on click
  only). Same motion/fallback contracts as MagicUI.

### SPE-46340 — Palette remap, lib, package, tests, guard

- `packages/ui/src/tokens.css`: charcoal `#1d1e22`, katalyst
  `#10b050`, accent `#1cc05d`, Anybody stacks, 160/320/750 ms.
- `packages/ui/src/lib/anime.ts`: `createKatalystScope`,
  `reveal`, `wordsRise`, `flipMorph`, `follow`, `ticking` —
  playbook easings/durations, idle-sleep, width-only refresh,
  reduced-motion branch, `reveal-fallback` contract. `wordsRise`
  degrades honestly (warn + unsplit text) where `splitText`
  cannot run — proven by jsdom, same guarantee as no-JS.
- Packaging mirrors `@swcstudio/react` (rslib multi-entry,
  per-dir exports, `tokens.css` copy, `css.d.ts`, tsconfig React-18
  `paths` pin). `PROVENANCE.md`: per-component sections +
  exclusion ledger (second-engine, next/*, shiki/cobe/canvas
  weight, high port risk).
- 19 Rstest smoke tests green (13 render + 6 lib).
- `scripts/check-no-framer-motion.sh` + `motion-engine-guard` CI
  job: sources + lockfile carry zero motion imports.
- Showcase composition: `apps/example` (+ template parity)
  composes Spotlight + Marquee + Bento; `@swcstudio/ui`
  `workspace:*` wired through the scaffold `FRAMEWORK_PACKAGES`
  mechanism with 5 new scaffold assertions.

## Integration fixes (join discoveries, all verified)

- React-18 `paths` pin repeated for `packages/ui/tsconfig.json`
  (same hidden-hoist `@types/react` 19 leak as Phase 3).
- `css.d.ts` (`declare module '*.css'`) for port stylesheets.
- rslib dts demanded anime-typed `root` (`HTMLElement |
  SVGElement`) and defined `scope` — fixed in lib.
- Turborepo ignores `package.json` `turbo` keys here, so the
  (briefly added) docs outputs key was removed and Rspress
  `outDir: 'dist'` aligns with the root `dist/**` outputs
  instead (Phase 3 branch content, kept).

## Verification (branch tip)

- `turbo run build lint typecheck test --force`: **34/34 exit 0**.
- `pnpm --filter @swcstudio/create-katalyst test:scaffold`:
  **PASSED** (exit 0, incl. ui markers + ui packing).
- `apps/example` `deno task build`: **exit 0**.
- Rspress docs build (expanded content): **exit 0** (dead-anchor
  check active).
- Browser proofs: worker backend (checksum 474.000, zero console
  errors); composed landing smoke: hero + Marquee + Bento +
  Spotlight render, Engine **live** (WebGL path — stacked
  machine, `engine-field` pool HUD: submitted/completed 59,
  failed 0, last beat 175.7 ms pool, drops 0), zero console
  errors. Headless fallback path also observed earlier with zero
  errors — the probe routes either way honestly.
