# @swcstudio/ui — Provenance ledger

Every component in this package is a port: the visual design comes from an
upstream open-source component collection, the motion is re-implemented on
`src/lib/anime.ts` (anime.js v4) and the styling on `src/tokens.css`. No
upstream file is vendored; no framer-motion, Next.js, shiki, cobe, or canvas
engine ships in this package (verified: zero `framer-motion` / `next/*`
imports anywhere under `packages/ui`).

Licence notes below are the upstream terms at port time. Upstream licences
govern the design being re-implemented; all code in this package is written
fresh against the lib helpers.

---

## magic/marquee — Marquee

- Source: Magic UI — https://magicui.design/docs/components/marquee
- Licence: MIT (github.com/magicuidotdev/magicui).
- Ported: the infinite CSS-translate marquee row/column, pause-on-hover,
  configurable repeat/gap/direction, reverse and vertical variants.
- Changed: keyframe loop rebuilt as a `ticking()` engine-clock loop (constant
  velocity, no drift on tab-hide); spacing/sizing via token variables.
- framer-motion removable: the upstream marquee never needed it — it is pure
  CSS keyframes. Nothing to replace.

## magic/meteors — Meteors

- Source: Magic UI — https://magicui.design/docs/components/meteors
- Licence: MIT (github.com/magicuidotdev/magicui).
- Ported: the meteor shower overlay (count, angle, trail gradient, randomised
  delay/duration per meteor).
- Changed: per-meteor tail animation driven by `ticking()` offsets instead of
  per-element CSS animation delays; colours from `--color-katalyst*`.
- framer-motion removable: upstream is CSS keyframes only; no JS animation
  engine involved.

## magic/bento — Bento Grid

- Source: Magic UI — https://magicui.design/docs/components/bento-grid
- Licence: MIT (github.com/magicuidotdev/magicui).
- Ported: the bento grid shell (cells, spans, header/icon/title/description
  slots) plus the click-to-expand takeover.
- Changed: the expand morph re-implemented as `flipMorph()` (measure, lock
  grid height, invert, play 560ms `out(4)`); cell entrances use `reveal()`
  on the outer cell while the morph owns the inner card, so the two never
  cancel each other (replace-composition gotcha).
- framer-motion removable: upstream used `layoutId` shared-layout morphing;
  FLIP on measured rects covers the same transition deterministically, and
  reduced-motion collapses it to an instant layout switch.

## magic/shiny-text — Animated Shiny Text

- Source: Magic UI — https://magicui.design/docs/components/animated-shiny-text
- Licence: MIT (github.com/magicuidotdev/magicui).
- Ported: the shine sweep across text (background-clip gradient, shine width
  and duration props).
- Changed: gradient tokens point at `--color-katalyst-accent`; sweep runs on
  the `ticking()` clock so hidden tabs do not desync it.
- framer-motion removable: upstream is a CSS background-position animation;
  no JS engine was ever required.

## magic/aurora — Aurora Text

- Source: Magic UI — https://magicui.design/docs/components/aurora-text
- Licence: MIT (github.com/magicuidotdev/magicui).
- Ported: the blurred multi-stop gradient wash behind/through display text.
- Changed: whole-block gradient only (per-word blur was a scroll-cost trap —
  see motion-playbook); shimmer via `ticking()` instead of CSS keyframes so
  it sleeps with the engine; palette remapped to charcoal/katalyst/accent.
- framer-motion removable: upstream motion is CSS keyframes; the port keeps
  it that way, clocked by the engine.

## magic/border-beam — Border Beam

- Source: Magic UI — https://magicui.design/docs/components/border-beam
- Licence: MIT (github.com/magicuidotdev/magicui).
- Ported: the light beam travelling the border (size, duration, delay,
  anchor and colour props, reverse variant).
- Changed: beam position driven by `ticking()` progress (offset-path) so the
  loop pauses when the engine sleeps; beam colour defaults to accent token.
- framer-motion removable: upstream runs on CSS offset-path keyframes; no
  engine dependency existed.

## magic/typing — Typing Animation

- Source: Magic UI — https://magicui.design/docs/components/typing-animation
- Licence: MIT (github.com/magicuidotdev/magicui).
- Ported: typewriter reveal with per-character stagger, start delay, loop
  and cursor variants.
- Changed: character stepping scheduled through `createKatalystScope()`
  (reverts cleanly on unmount/resize) instead of ad-hoc timeouts; respects
  reduced-motion by rendering the full string instantly.
- framer-motion removable: upstream used `useInView` + per-letter variants;
  an in-view `onScroll` trigger plus staggered opacity covers it — no spring
  or layout engine is involved in stepping characters.

## aceternity/infinite-cards — Infinite Moving Cards

- Source: Aceternity UI — https://ui.aceternity.com/components/infinite-moving-cards
- Licence: upstream free copy-paste use (no OSI licence file shipped
  upstream; re-confirm before any publish outside this repo).
- Ported: the infinite testimonial rail (direction, speed, pause-on-hover).
- Changed: track duplicated for the seamless loop; translation driven by
  `ticking()` engine time (constant px/s, jump-free across tab-hide) instead
  of CSS keyframes with magic durations.
- framer-motion removable: upstream is CSS animation; the port only changes
  the clock source.

## aceternity/text-generate — Text Generate Effect

- Source: Aceternity UI — https://ui.aceternity.com/components/text-generate-effect
- Licence: upstream free copy-paste use (no OSI licence file shipped
  upstream; re-confirm before any publish outside this repo).
- Ported: word-by-word opacity reveal on scroll into view, filter-blur
  variant omitted by default.
- Changed: built directly on `wordsRise()` (splitText words, stagger 70,
  onScroll sync 0.45) inside a `createKatalystScope()`; blur kept off per
  the paint-cost rule.
- framer-motion removable: upstream used `useInView` + staggered variants;
  an onScroll trigger with stagger covers the identical effect — word reveal
  needs sequencing, not physics.

## aceternity/tracing-beam — Tracing Beam

- Source: Aceternity UI — https://ui.aceternity.com/components/tracing-beam
- Licence: upstream free copy-paste use (no OSI licence file shipped
  upstream; re-confirm before any publish outside this repo).
- Ported: the gradient beam that traces content height with scroll progress
  plus the running glow dot.
- Changed: progress bound to an onScroll-synced timeline (sync 0.6–0.7 for
  the long scene) instead of `useScroll`/`useSpring`; dot position derived
  from the same scrubbed value so beam and dot cannot disagree.
- framer-motion removable: the spring was cosmetic smoothing on a scroll
  value; onScroll sync smoothing provides it natively, so the second engine
  added nothing.

## aceternity/spotlight — Spotlight

- Source: Aceternity UI — https://ui.aceternity.com/components/spotlight
- Licence: upstream free copy-paste use (no OSI licence file shipped
  upstream; re-confirm before any publish outside this repo).
- Ported: the mouse-following radial spotlight wash (size/colour props).
- Changed: pointer tracking via `follow()` (createAnimatable retarget, mouse
  only, rects cached on enter); gradient stops use brand tokens.
- framer-motion removable: upstream used `useMotionValue` + `useMotionTemplate`
  for the gradient; a retargeted animatable writing the same custom
  properties is equivalent — motion values were only a pointer cache.

## aceternity/tabs — Animated Tabs

- Source: Aceternity UI — https://ui.aceternity.com/components/tabs
- Licence: upstream free copy-paste use (no OSI licence file shipped
  upstream; re-confirm before any publish outside this repo).
- Ported: tab bar with sliding active pill, fade/slide panel transitions,
  keyboard traversal (roving tabindex, arrows/Home/End).
- Changed: pill slide is `animate()` x/width 320ms `inOut(3)` (ui token);
  panel swap is opacity/y 320ms — the `layoutId` pill morph becomes an
  explicit FLIP-free tween on measured offsets; content visible without JS
  via the reveal-fallback contract and `<button>` semantics kept.
- framer-motion removable: `layoutId` is the only engine feature used, and
  only for a 1-D pill slide — a measured tween reproduces it exactly.

## aceternity/typewriter — Typewriter Effect

- Source: Aceternity UI — https://ui.aceternity.com/components/typewriter-effect
- Licence: upstream free copy-paste use (no OSI licence file shipped
  upstream; re-confirm before any publish outside this repo).
- Ported: multi-word loop with per-word class names, character stepping and
  blinking cursor.
- Changed: stepping owned by the katalyst scope (revert on unmount), cursor
  blink on the `ticking()` clock; reduced-motion renders the first word
  statically.
- framer-motion removable: upstream variants only sequence opacity per
  character; stagger covers sequencing without an engine.

---

## Exclusion ledger

Components reviewed and NOT ported, one-line reason each. Categories:
second-engine (needs an animation engine anime.js cannot cover),
next/* coupling (imports Next.js-only modules), shiki/cobe/canvas weight
(drags a heavy renderer/highlighter), high port risk (motion deeply fused
to framer-motion scroll/layout primitives with no faithful mapping).

- Magic UI Globe — cobe canvas weight: ships the cobe globe renderer + its
  WebGL state, not a DOM animation.
- Magic UI Code Comparison / Code Block — shiki weight: syntax highlighting
  via shiki grammars + theme WASM is a highlighter dependency, not motion.
- Magic UI Particles — canvas weight: full-screen particle canvas loop is a
  second engine beside anime.js idle-sleep rules.
- Magic UI Dock — high port risk: icon magnification fuses pointer springs
  to layout in a way with no stable FLIP mapping.
- Magic UI Marquee 3D / Animated List — second-engine: spring-chained list
  physics need framer's spring solver, not keyframe/anime tweens.
- Magic UI iPhone 15 Pro / Safari Mockup — next/* coupling: device frames
  import next/image with static sizing contracts.
- Aceternity Background Beams / Vortex / Wavy Background — canvas weight:
  animated canvases (beams, simplex noise, sine waves) are GPU loops, not
  anime.js tweens.
- Aceternity Sticky Scroll Reveal — high port risk: pinned-section scrub
  fused to useScroll/useTransform chains with no faithful one-pass mapping.
- Aceternity Apple Cards Carousel / Google Gemini Effect — high port risk:
  layoutId carousel + scroll-linked SVG stroke choreography depend on
  framer layout projection.
- Aceternity Navbar / Sidebar layouts — next/* coupling: built on
  next/link + next/navigation routing primitives.
