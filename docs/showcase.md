---
title: Showcase Engine
description: The default-page 3D engine — spectrum rig geometry on Katalyst tokens, driven by Anime.js and the multithreading pool.
---

# Showcase Engine

The example app's landing page (`apps/example`, and every scaffolded
project) centres on a 3D engine: the spectrumwebco-marketing engine rig
ported to Katalyst's green-on-charcoal brand, wrapped in a particle field
computed by the multithreading module. It is a progressive enhancement —
the page content renders with or without JavaScript, and the stage loads
only after first paint.

## What you see

- **The rig** — chassis, six pistons, a glass core with an emissive
  crystal, three counter-spinning rotors, a finned crown with emitter,
  four cartridge bays, and a 27-unit swarm ring. Geometry and material
  layout mirror spectrum's `lib/engine/parts.ts`; the ink is remapped to
  the brand tokens (`#10b050` / `#1cc05d` on `#1d1e22`).
- **The particle field** — 100,000 particles × 4 substeps per beat,
  advanced by `physics.integrate` on the named pool `engine-field`
  (the ENGINE-BENCH design point). One `THREE.Points` draw call.
- **The spine** — an Anime.js timeline scrubbed by scroll (`seek`, never
  play-on-enter): four full turns of the swarm orbit across the section,
  plus ambient drift, piston stroke and crystal pulse on the frame clock.
- **The HUD** — measured numbers only: pool `stats()`, last-beat duration
  and backend, stale/queue-full drop counters, scene instance counts.

## How it is wired

```
HomePage ── <Engine/> ── after first paint (double-rAF + idle)
              │  dynamic import('animejs/adapters/three')  (non-fatal)
              │  dynamic import('./scene') + import('animejs')
              ▼
        createEngineScene(canvas, 100_000)   ← three.js, compileAsync + prewarm
              │
   scroll ── timeline.seek(progress·1000) ── scrubState.v
              │
   frame loop ── FieldScheduler.request(field, backend)
              │        └─ physicsIntegrate(getPool('engine-field'), …)
              ▼
        scene.setParticles(state); scene.update(scrub, timeSec)
```

Three modules, three jobs:

| Module                        | Job                                                     |
| ----------------------------- | ------------------------------------------------------- |
| `src/engine/Engine.tsx`       | Mount, lifecycle, scroll scrub, HUD, toggles, fallbacks |
| `src/engine/scene.ts`         | three.js rig + renderer; renders only inside `update()` |
| `src/engine/particleField.ts` | Named pool + coalescing beat scheduler + telemetry      |

## The pool contract

The field never talks to a backend directly — it goes through the named
pool, so the browser export condition routes pool-destined calls to the
Web Worker + WASM backend while everything else stays on the main-thread
fallback:

```ts
import { definePool, getPool, hasPool, physicsIntegrate } from '@swcstudio/multithreading'

if (!hasPool('engine-field')) {
  definePool('engine-field', { backend: 'auto' })
}
const state = new Float64Array(6 * 100_000) // interleaved particle state, stride 6
const next = await physicsIntegrate(getPool('engine-field'), state, {
  dt: 1 / 60,
  steps: 4,
  gravity: 9.8,
  damping: 0.05,
  attractor: 5.0,
  center: [0, 0, 0],
  bounds: [-10, 10],
  restitution: 0.7,
})
```

The `FieldScheduler` coalesces beats: at most one is in flight; requests
that arrive mid-beat collapse into a single pending beat holding the
latest state (stale beats are counted, never queued). A `QueueFullError`
is telemetry — the previous frame is kept and the loop continues. See
[Pools](./pools.md) for sizing and [Multithreading](./multithreading.md) for
routing thresholds.

## Motion rules (motion-playbook)

The stage follows the house rules the framework inherited from
spectrumweb.co:

1. **First paint is CSS.** `three` and `animejs` are only touched inside
   dynamic imports after a double-rAF + idle callback; the hero entrance
   is a keyframe animation, and content is visible without JS.
2. **Scrub, never hijack.** Scroll seeks the timeline; layout is measured
   once and re-read on resize — never per frame.
3. **Fixed pixel ratio.** `min(devicePixelRatio, 2)` for the whole visit,
   re-applied on screen-density changes. Resolution is never downgraded
   from frame timing.
4. **Instanced repeats.** Swarm, blades, fins, ports, bolts and struts are
   `InstancedMesh` systems — one draw call each; the particle field is a
   single `Points` system.
5. **Prewarm.** `compileAsync` (with a `compile` fallback) plus one render
   before the first visible frame — no half-built stage.
6. **Idle and hidden render nothing.** The frame loop skips when the
   section is off-screen (`IntersectionObserver`) or the tab is hidden;
   pause freezes beats and ambient alike.
7. **Pointer lean is a spring-damper**, smoothed inline — no per-move
   animation objects.

## Honest fallbacks

| Condition                                                     | Behaviour                                    |
| ------------------------------------------------------------- | -------------------------------------------- |
| No WebGL (real capability probe incl. shader-precision tiers) | Static branded hero; all page content usable |
| No `Worker`                                                   | Main-thread fallback forced, HUD note shown  |
| `prefers-reduced-motion: reduce`                              | One still frame; no scrub, no ambient        |
| Motion libraries fail to load                                 | Static hero + note                           |
| Renderer construction fails                                   | Static hero + note                           |

## Controls

- **Backend toggle** — pool (`engine-field`) vs main-thread fallback, so
  you can watch the HUD numbers change between routes.
- **Pause / Resume** — freezes beats and ambient motion.

## Verification depth

- Cross-backend parity at the design point is bitwise: `physics.integrate`
  at N = 0 / 1 / 8,192 / 100,000 is identical between the WASM kernel layer
  and the TS fallback (Uint32-pair comparison), and the WASM kernel runs
  the 100k × 4 beat in ~17 ms vs ~52 ms fallback.
- The scene graph is provable without a GPU: rig counts (27 swarm / 3
  rotors / 19 crown pieces), 8 instanced systems, one Points draw call,
  fixed DPR, pointer lean and full disposal.
- Real-browser receipts (worker backend, pooled beats, zero console
  errors) come from `tools/browser-proof/` against the production dist —
  see [Hosting](./hosting.md) for the serve requirements (`.wasm` MIME,
  COOP/COEP for SharedArrayBuffer).

## Next steps

- [Multithreading](./multithreading.md) — backends, routing, cancellation.
- [Pools](./pools.md) — named pools and per-workload sizing.
- [Hosting](./hosting.md) — where each backend runs, and the header recipe.
