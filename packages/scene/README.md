# @swcstudio/scene

The Katalyst showcase scene: a central brand-motif 3D object (the
spectrum engine rig in green-on-charcoal) orbited by a **cube field
whose physics is the product** — every cube body is stepped by the
`physics.integrate` kernel through the named pool `showcase-field`,
so the scene is a live demonstration of `@swcstudio/multithreading`,
not a decoration next to one.

Design point (`.planning/research/CUBE-FIELD-BENCH.md`, SPE-47634):
**16,000 cubes × 4 steps** — pooled (Worker + WASM) ≈1.1–1.7 ms per
beat vs the main-thread fallback's ≈2.7–4.0 ms. Low-power tier:
4,000. Supported maximum: 32,000.

## Entries

- `@swcstudio/scene` — renderer-free core: `CubeField` (state,
  formation steering, coalescing beat scheduler, telemetry),
  formations (`orbit` / `ring` / `grid` / `scatter`), HUD telemetry
  formatting.
- `@swcstudio/scene/scene` — the three.js rig: `createShowcaseScene`.
- `@swcstudio/scene/react` — `ShowcaseScene`, the React mount:
  stage, degradation ladder, telemetry HUD, controls.

## The ladder

The mount degrades honestly, in order: Worker + WASM pool →
main-thread fallback (HUD-labelled, toggle disabled) → static hero
without WebGL → one still frame under reduced motion → the page's
own content without JS. Nothing is ever silently downgraded: the
HUD always names the backend that actually stepped the last beat.

## Styling

The mount renders with class names (`showcase-scene`,
`showcase-sticky`, `showcase-stage`, `showcase-canvas`,
`showcase-static`, `showcase-bar`, `showcase-controls`,
`showcase-hud`, `showcase-note`) and no stylesheet of its own — the
consuming app owns the CSS, as the example app does in its
`App.css`. The stage section is as tall as the scroll choreography
needs; `.showcase-sticky` pins the stage + HUD while it scrolls.

## Interactions

- **Scroll** scrubs the spine timeline and morphs the field through
  the formation sequence (the field flies between shapes; nothing
  teleports).
- **Click / tap the canvas** injects a clamped radial impulse
  through the pool at the picked field point; the **Impulse**
  button does the same from the centre, for keyboard users.
- **Backend toggle** switches the next beats between the pool and
  the main-thread fallback — the HUD's measured step time is the
  difference, live.
