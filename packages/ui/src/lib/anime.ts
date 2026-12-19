/**
 * @swcstudio/ui — shared anime.js v4 motion helpers.
 *
 * Every ported component drives its motion through these six functions
 * instead of framer-motion. Patterns follow the motion-playbook:
 * field guide (docs/03-animejs-v4.md) and recipes (docs/08-recipes.md).
 *
 * Durations come from the token scale (see ../tokens.css):
 * micro 160ms for hovers/presses, ui 320ms for panel/tab transitions,
 * entrance 750ms for first-paint rises. Easings: `out(3)`/`out(4)` for
 * arrivals, `in(2)` for exits, `linear` for holds and scrubbed clocks.
 *
 * reveal-fallback contract: ports mark motion-hidden blocks with
 * `data-reveal` inside a `.motion` ancestor and add `.motion-ready` to
 * that ancestor once the anime.js setup is live. If the setup never runs,
 * tokens.css animates the block back to `opacity: 1` after 2.5s (and
 * immediately under prefers-reduced-motion), so content is never stuck
 * invisible without JS.
 */

import {
  animate,
  createAnimatable,
  createScope,
  createTimer,
  engine,
  onScroll,
  splitText,
  stagger,
  type TextSplitter,
} from 'animejs'

/**
 * Owns every anime.js instance under `el`. The scope setup branches on the
 * `reduce` media query (reduced-motion runs layout only, no tweens), and a
 * debounced resize listener calls `refresh()` only when the viewport width
 * actually changed (mobile URL bars fire height-only resizes constantly).
 */
export function createKatalystScope(el: HTMLElement | SVGElement): {
  revert(): void
  refresh(): void
} {
  const scope = createScope({
    root: el,
    mediaQueries: { reduce: '(prefers-reduced-motion: reduce)' },
  }).add((self) => {
    if (self?.matches.reduce) return
  })

  let width = window.innerWidth
  let timer = 0
  const onResize = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      if (Math.abs(window.innerWidth - width) < 2) return
      width = window.innerWidth
      scope.refresh()
    }, 220)
  }
  window.addEventListener('resize', onResize)

  return {
    revert() {
      window.removeEventListener('resize', onResize)
      window.clearTimeout(timer)
      scope.revert()
    },
    refresh() {
      scope.refresh()
    },
  }
}

/**
 * Scroll-scrubbed pass-through: the block fades/slides in as it enters
 * (`out(3)` arrival), holds readable through the viewport centre, then fades
 * out as it leaves (`in(2)` exit). Only the proportions matter — the 1000ms
 * total is an arbitrary clock the scroll position scrubs across.
 * `opts.hold` (0–0.9, default 0.55) is the fraction of the pass spent held.
 */
export function reveal(el: Element, opts?: { hold?: number }): ReturnType<typeof animate> {
  const total = 1000
  const holdFrac = Math.min(0.9, Math.max(0, opts?.hold ?? 0.55))
  const inFrac = (1 - holdFrac) * 0.45
  const a = Math.round(inFrac * total)
  const b = Math.round(holdFrac * total)
  const c = total - a - b
  return animate(el, {
    opacity: [
      { from: 0, to: 1, duration: a, ease: 'out(2)' },
      { to: 1, duration: b, ease: 'linear' },
      { to: 0, duration: c, ease: 'in(2)' },
    ],
    y: [
      { from: 42, to: 0, duration: a, ease: 'out(3)' },
      { to: 0, duration: b, ease: 'linear' },
      { to: -30, duration: c, ease: 'in(2)' },
    ],
    autoplay: onScroll({
      target: el,
      enter: 'bottom top',
      leave: 'top bottom',
      sync: 0.45,
    }),
  })
}

/**
 * Headline words rising from below a clipping line, reading order, scrubbed
 * with the scroll at 0.45 smoothing. Wraps words via splitText; call
 * `split.revert` semantics aside, teardown is owned by the enclosing
 * createKatalystScope.
 */
export function wordsRise(el: Element): () => void {
  let split: TextSplitter
  try {
    split = splitText(el, { words: { wrap: 'clip' } })
  } catch (err) {
    console.warn(
      'wordsRise: split unavailable, leaving text unsplit',
      err instanceof Error ? err.message : err,
    )
    return () => {}
  }
  const animation = animate(split.words, {
    y: ['110%', '0%'],
    opacity: [0, 1],
    duration: 600,
    ease: 'out(3)',
    delay: stagger(70),
    autoplay: onScroll({
      target: el,
      enter: 'bottom top',
      leave: 'bottom-=38% top',
      sync: 0.45,
    }),
  })
  return () => {
    animation.revert()
    ;(split as unknown as { revert?: () => void }).revert?.()
  }
}

const flipFirst = new WeakMap<Element, DOMRect>()
const flipActive = new WeakMap<Element, () => void>()

/**
 * FLIP morph for one element across a layout change (e.g. a bento cell
 * taking over the grid). Call once before the change (records First) and
 * once after (measures Last, then inverts and plays over 560ms `out(4)`).
 * The grid's current height is expected to be locked by the caller so the
 * page does not jump; inline styles set by the tween are restored when it
 * completes. No-ops under prefers-reduced-motion (layout switches
 * instantly) and when nothing moved. Pass `from` when the element is newly
 * mounted and has no recorded First (e.g. a pill that remounts per tab).
 */
export function flipMorph(el: Element, from?: DOMRect | null): () => void {
  const box = el as HTMLElement
  const next = box.getBoundingClientRect()
  const prev = from ?? flipFirst.get(el)
  flipFirst.set(el, next)
  const noop = () => {}
  if (!prev) return noop
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return noop
  if (
    prev.left === next.left &&
    prev.top === next.top &&
    prev.width === next.width &&
    prev.height === next.height
  ) {
    return noop
  }
  // A second morph cancels the in-flight tween; restore the inline styles it
  // set so x/y/width/height never leak to the element.
  flipActive.get(el)?.()
  const cssText = box.style.cssText
  const restore = () => {
    flipActive.delete(el)
    box.style.cssText = cssText
  }
  const animation = animate(box, {
    x: [prev.left - next.left, 0],
    y: [prev.top - next.top, 0],
    width: [prev.width, next.width],
    height: [prev.height, next.height],
    duration: 560,
    ease: 'out(4)',
    onComplete: restore,
    onCancel: restore,
  })
  flipActive.set(el, () => {
    animation.cancel()
    restore()
  })
  return () => {
    animation.cancel()
    restore()
  }
}

/**
 * Magnetic pull toward the pointer: the element follows the cursor with a
 * `createAnimatable` retarget (no new animations per move), scaled by
 * `opts.strength` (default 0.35) from the element's own centre. Rects are
 * read on pointerenter, never on pointermove. Mouse only — touch devices
 * and non-hover contexts get nothing. Returns a cleanup that removes the
 * listeners; callers must run it on unmount.
 */
export function follow(el: Element, opts?: { strength?: number }): (() => void) | undefined {
  if (!window.matchMedia('(hover: hover)').matches) return undefined
  const strength = opts?.strength ?? 0.35
  const box = el as HTMLElement
  const pull = createAnimatable(box, { x: 0, y: 0, ease: 'out(3)' })
  let rect: DOMRect | null = null
  const onEnter = () => {
    rect = box.getBoundingClientRect()
  }
  const onLeave = () => {
    rect = null
    pull.x(0)
    pull.y(0)
  }
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || !rect) return
    pull.x((e.clientX - rect.left - rect.width / 2) * strength)
    pull.y((e.clientY - rect.top - rect.height / 2) * strength)
  }
  box.addEventListener('pointerenter', onEnter)
  box.addEventListener('pointerleave', onLeave)
  window.addEventListener('pointermove', onMove, { passive: true })
  return () => {
    box.removeEventListener('pointerenter', onEnter)
    box.removeEventListener('pointerleave', onLeave)
    window.removeEventListener('pointermove', onMove)
  }
}

/**
 * Pointer tracking: `layer` is translated to the pointer's position inside
 * `container` (a `createAnimatable` retarget, no new animations per move).
 * The layer must be positioned at the container's top-left; the container's
 * rect is read on pointerenter, never on pointermove. Mouse only — touch
 * devices and non-hover contexts get nothing. Listeners live on `container`
 * (a `pointer-events: none` decorative layer never receives pointer events).
 * Returns a cleanup that removes the listeners; callers must run it on unmount.
 */
export function trackPointer(container: Element, layer: Element): (() => void) | undefined {
  if (!window.matchMedia('(hover: hover)').matches) return undefined
  const follower = createAnimatable(layer as HTMLElement, { x: 0, y: 0, ease: 'out(3)' })
  let rect: DOMRect | null = null
  const moveTo = (e: PointerEvent, bounds: DOMRect) => {
    follower.x(e.clientX - bounds.left)
    follower.y(e.clientY - bounds.top)
  }
  const onEnter = (e: Event) => {
    const event = e as PointerEvent
    if (event.pointerType !== 'mouse') return
    rect = container.getBoundingClientRect()
    moveTo(event, rect)
  }
  const onMove = (e: Event) => {
    const event = e as PointerEvent
    if (event.pointerType !== 'mouse' || !rect) return
    moveTo(event, rect)
  }
  const onLeave = () => {
    rect = null
  }
  container.addEventListener('pointerenter', onEnter)
  container.addEventListener('pointermove', onMove, { passive: true })
  container.addEventListener('pointerleave', onLeave)
  return () => {
    container.removeEventListener('pointerenter', onEnter)
    container.removeEventListener('pointermove', onMove)
    container.removeEventListener('pointerleave', onLeave)
  }
}

const WAKE_EVENTS = [
  'scroll',
  'wheel',
  'pointermove',
  'pointerdown',
  'touchstart',
  'touchmove',
  'keydown',
  'focusin',
  'input',
  'submit',
] as const

/**
 * Ambient-motion clock owned by the anime.js engine: `cb` receives engine
 * time in seconds (frozen across sleeps/tabs, so motion resumes instead of
 * jumping). The engine idles to sleep after 6s without input and wakes on
 * the next input event; because any starting animation re-wakes the engine,
 * the stillness check re-runs every second rather than once.
 */
export function ticking(cb: (t: number) => void): {
  pause(): void
  resume(): void
} {
  const loop = createTimer({
    autoplay: true,
    onUpdate: (self) => cb(self.currentTime / 1000),
  })

  let last = performance.now()
  let checker = 0
  let armed = false
  const onInput = () => {
    last = performance.now()
    if (engine.paused) engine.resume()
  }
  const arm = () => {
    if (armed) return
    armed = true
    for (const type of WAKE_EVENTS) {
      window.addEventListener(type, onInput, { passive: true, capture: true })
    }
    checker = window.setInterval(() => {
      if (document.hidden || performance.now() - last < 6000) return
      engine.pause()
    }, 1000)
  }
  const disarm = () => {
    if (!armed) return
    armed = false
    window.clearInterval(checker)
    for (const type of WAKE_EVENTS) {
      window.removeEventListener(type, onInput, { capture: true })
    }
  }
  arm()

  return {
    pause() {
      loop.pause()
      disarm()
    },
    resume() {
      last = performance.now()
      if (engine.paused) engine.resume()
      loop.resume()
      arm()
    },
  }
}
