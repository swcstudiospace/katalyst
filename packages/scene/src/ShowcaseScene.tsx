/**
 * Showcase scene mount (SPE-47635, upgraded SPE-48688 v0.5.1).
 *
 * The canvas is an enhancement — the page content around it renders
 * with or without JavaScript, and `three` / `animejs` are only ever
 * touched inside dynamic imports after first paint (motion-playbook
 * first-paint rule). The mount owns the degradation ladder, in
 * order:
 *
 * 1. Worker + WASM pool steps the field (`showcase-field`);
 * 2. no Worker → the main-thread fallback steps it, and the HUD
 *    says so (the backend toggle is disabled, never silent);
 * 3. no WebGL → the throwaway probe canvas (`webglAvailable`,
 *    run before `three` is imported) reports no usable context
 *    or shader precision → static hero (renderer construction
 *    failure in scene.ts is a second guard);
 * 4. reduced motion → one still frame, no beats, no scrub;
 * 5. no JS → nothing in this component enhances: the static
 *    stage block (title, neutral stage copy, disabled controls,
 *    placeholder HUD) is what renders, and the page's own content
 *    around it stays fully usable.
 *
 * Keyboard access: the canvas stage itself is pointer-only (and
 * aria-hidden); the keyboard equivalent of a canvas click impulse
 * is the "Impulse" button in the controls bar, which injects the
 * same impulse at the field centre and is reachable by Tab.
 *
 * Scroll scrubs an anime timeline (`seek`, never play-on-enter)
 * whose progress also drives the formation sequence: as the visitor
 * scrolls the tall stage section, the cube field physically morphs
 * orbit → ring → grid → scatter. The scrub is smoothed toward its
 * scroll target in the frame loop (the playbook `sync` idea,
 * sampled inline). Pointer lean is smoothed inline; clicks on the
 * canvas inject a clamped radial impulse through the pool at the
 * picked field point. DOM labels project from the rig's named
 * anchors each frame (transforms only; label heights are cached),
 * and a reticle follows the pointer over the canvas showing the
 * picked field coordinates — "click to ping". After 6s without
 * input the loop sleeps (no beats, no renders, HUD frozen) and
 * wakes on any scroll/pointer/key input, per the playbook idle
 * recipe. HUD numbers are measured only: pool `stats()`, per-beat
 * timings, drop counters.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  CubeField,
  type CubeTelemetry,
  clampCubeCount,
  DEFAULT_CUBE_COUNT,
  type FieldBackend,
  LOW_POWER_CUBE_COUNT,
} from './cubeField'
import { FORMATION_SEQUENCE, type FormationName } from './formations'
import type { ShowcaseScene as SceneRig } from './scene'
import {
  backendLabel,
  controlsLive,
  emptyHudNotes,
  failureNote,
  formatPoolStats,
  formatStepMs,
  formatThreads,
  type HudNotes,
  recoveredNotes,
  standingNote,
  visibleNote,
} from './telemetry'

type SceneStatus = 'loading' | 'ready' | 'no-webgl' | 'failed'

/** DOM labels projected from rig anchors (scene.ts `projectAnchors`). */
const SCENE_LABELS: ReadonlyArray<{ key: string; text: string }> = [
  { key: 'core', text: 'catalyst core' },
  { key: 'shell-0', text: 'lattice shell · inner' },
  { key: 'shell-1', text: 'lattice shell · mid' },
  { key: 'shell-2', text: 'thread vertices ×32' },
]

function afterFirstPaint(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>()
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => void })
        .requestIdleCallback
      if (idle) {
        idle(() => resolve())
      } else {
        setTimeout(resolve, 0)
      }
    })
  })
  return promise
}

/**
 * Cheap synchronous WebGL probe on a throwaway canvas, run BEFORE
 * dynamically importing three/animejs: construction, compile and
 * the precision dereference inside three must never be the first
 * thing to discover a degraded driver. Any throw / missing
 * context / missing precision format is simply `false`, and the
 * probe context is released via WEBGL_lose_context.
 */
function webglAvailable(): boolean {
  try {
    const probe = document.createElement('canvas')
    // Probe with the real renderer's attributes (scene.ts):
    // antialias/alpha/powerPreference — a failure only under
    // these must fail here, before three is imported.
    const attrs: WebGLContextAttributes = {
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    }
    const ctx = (probe.getContext('webgl2', attrs) ?? probe.getContext('webgl', attrs)) as
      | WebGLRenderingContext
      | WebGL2RenderingContext
      | null
    if (!ctx) {
      return false
    }
    try {
      return [ctx.HIGH_FLOAT, ctx.MEDIUM_FLOAT].some((tier) =>
        [ctx.VERTEX_SHADER, ctx.FRAGMENT_SHADER].every((stage) => {
          const format = ctx.getShaderPrecisionFormat(stage, tier)
          return format !== null && typeof format.precision === 'number'
        }),
      )
    } finally {
      // Release the probe context on every path — including a
      // throw from getShaderPrecisionFormat on a degraded driver,
      // which previously leaked it against the browser's context
      // budget.
      try {
        ctx.getExtension('WEBGL_lose_context')?.loseContext()
      } catch {
        // Already lost / extension unavailable: nothing to release.
      }
    }
  } catch {
    return false
  }
}

/** Low-power signals for the bench's step-down tier. */
function lowPowerDevice(): boolean {
  const cores = navigator.hardwareConcurrency
  if (typeof cores === 'number' && cores <= 4) {
    return true
  }
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  return typeof memory === 'number' && memory <= 4
}

export interface ShowcaseSceneProps {
  /**
   * Physics cubes in the field. Defaults to the bench's shipped
   * design point (16,000); on low-power device signals the default
   * steps down to `lowPowerCubeCount`. An explicit value is always
   * respected verbatim.
   *
   * MOUNT-ONLY: like `formations`, this is read once when the
   * stage mounts (the field and rig are built at that size).
   * Changing it after mount has no effect — remount the component
   * (e.g. via `key`) to apply a new value.
   */
  cubeCount?: number
  /** Cube count for the low-power step-down (bench tier: 4,000). Mount-only, like `cubeCount`. */
  lowPowerCubeCount?: number
  /**
   * Formation sequence the scroll scrub cycles through.
   * MOUNT-ONLY: read once at mount; later prop changes are
   * ignored (remount to apply). The HUD and the field both read
   * the mount-time sequence, so they can never disagree.
   */
  formations?: readonly FormationName[]
  /** Called when the scrub enters a new formation. */
  onFormationChange?: (formation: FormationName, index: number) => void
  /**
   * Optional overlay rendered inside the sticky stage (caption
   * cards, formation stories). Pointer events are disabled on the
   * overlay container — the canvas keeps its clicks.
   */
  overlay?: React.ReactNode
  className?: string
}

interface HudState {
  status: SceneStatus
  backend: FieldBackend
  paused: boolean
  /** Idle-slept (playbook idle recipe): loop frozen until input. */
  asleep: boolean
  workerMissing: boolean
  reducedMotion: boolean
  lowPower: boolean
  cubeCount: number
  notes: HudNotes
  telemetry: CubeTelemetry | null
}

export function ShowcaseScene(props: ShowcaseSceneProps) {
  const {
    cubeCount: cubeCountProp,
    lowPowerCubeCount = LOW_POWER_CUBE_COUNT,
    formations = FORMATION_SEQUENCE,
    onFormationChange,
    overlay,
    className,
  } = props
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const sectionRef = useRef<HTMLElement | null>(null)
  const labelRefs = useRef<Map<string, HTMLSpanElement>>(new Map())
  const labelHeightsRef = useRef<Map<string, number>>(new Map())
  const reticleRef = useRef<HTMLDivElement | null>(null)
  const controlsRef = useRef({ backend: 'pool' as FieldBackend, paused: false })
  const formationCallbackRef = useRef(onFormationChange)
  // Mount-time configuration, read through a ref so the mount effect
  // below is exhaustive by construction: the field's cube count and
  // formation sequence are stage constants, fixed when the stage
  // mounts, exactly as the v0.2 engine treated its design point.
  // The refs are written in a layout effect (never during render),
  // declared before the mount effect so the mount effect reads the
  // first commit's values.
  const configRef = useRef({ cubeCountProp, lowPowerCubeCount, formations })
  useLayoutEffect(() => {
    formationCallbackRef.current = onFormationChange
    configRef.current = { cubeCountProp, lowPowerCubeCount, formations }
  })
  // The render path (HUD formation fallback) reads this mount-time
  // snapshot too, so the HUD can never contradict the field when a
  // parent re-renders with different props after mount.
  const [mountFormations] = useState(() => formations)
  const sceneRef = useRef<SceneRig | null>(null)
  const fieldRef = useRef<CubeField | null>(null)
  const [backend, setBackendState] = useState<FieldBackend>('pool')
  const [paused, setPausedState] = useState(false)
  const [hud, setHud] = useState<HudState>({
    status: 'loading',
    backend: 'pool',
    paused: false,
    asleep: false,
    workerMissing: false,
    reducedMotion: false,
    lowPower: false,
    cubeCount: clampCubeCount(cubeCountProp ?? DEFAULT_CUBE_COUNT),
    notes: emptyHudNotes(),
    telemetry: null,
  })

  useEffect(() => {
    const { cubeCountProp, lowPowerCubeCount, formations } = configRef.current
    let cancelled = false
    let scene: SceneRig | null = null
    let raf = 0
    let observer: IntersectionObserver | null = null
    let onScroll: (() => void) | null = null
    let onPointer: ((event: PointerEvent) => void) | null = null
    let onResize: (() => void) | null = null
    let onVisibility: (() => void) | null = null
    let onWakeInput: (() => void) | null = null
    let onCanvasEnter: (() => void) | null = null
    let onCanvasLeave: (() => void) | null = null
    let visible = true
    let hudTimer = 0
    let idleTimer = 0
    // rAF handles owned by run() below; hoisted so cleanup can
    // cancel them on unmount instead of letting them fire (and,
    // for restoreRaf, reschedule a second frame before bailing).
    let restoreRaf = 0
    let reticleRaf = 0
    // Scroll-scrub rAF handle (B-2): tracked so cleanup can cancel
    // a queued applyScrub instead of letting it fire after unmount.
    let scrubRaf = 0
    // Early-wake remover (B-6), anime timeline handle (B-7) and
    // media-query remover (B-9), assigned inside run() and hoisted
    // here so the effect cleanup can always reach them.
    let removeEarlyWakeInput: (() => void) | null = null
    let timelineHandle: { pause: () => void; revert?: () => void } | null = null
    let removeMediaListeners: (() => void) | null = null

    const lowPower = cubeCountProp === undefined && lowPowerDevice()
    // The one shared clamp, resolved once: the field, the scene
    // and the HUD all report this count — never the raw prop (an
    // explicit count above the max, fractional, or NaN would
    // otherwise be reported while a different count renders).
    const cubeCount = clampCubeCount(
      cubeCountProp ?? (lowPower ? lowPowerCubeCount : DEFAULT_CUBE_COUNT),
    )
    const field = new CubeField(cubeCount)
    fieldRef.current = field

    const setPartial = (part: Partial<HudState>): void => {
      if (!cancelled) {
        setHud((prev) => ({ ...prev, ...part }))
      }
    }

    const run = async (): Promise<void> => {
      const canvas = canvasRef.current
      const section = sectionRef.current
      if (!canvas || !section) {
        // Refs gone before the run started: a terminal failure
        // beats leaving the HUD on 'loading' forever.
        setPartial({
          status: 'failed',
          notes: standingNote(
            emptyHudNotes(),
            'The stage elements were unavailable — showing the static hero.',
          ),
        })
        return
      }
      let reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const workerMissing = typeof Worker === 'undefined'
      if (workerMissing) {
        controlsRef.current.backend = 'fallback'
        setBackendState('fallback')
      }
      // The HUD's two note slots (F-21): the standing explanation
      // set here (Workers unavailable / low-power step-down) must
      // survive a later beat failure and its recovery.
      let currentNotes = standingNote(
        emptyHudNotes(),
        workerMissing
          ? 'Web Workers unavailable — running the main-thread fallback.'
          : lowPower
            ? `Low-power device signals — the field steps down to ${cubeCount.toLocaleString()} cubes (bench tier).`
            : null,
      )
      const pushNotes = (next: HudNotes): void => {
        currentNotes = next
        setPartial({ notes: next })
      }
      setPartial({
        workerMissing,
        reducedMotion,
        lowPower,
        cubeCount,
        backend: controlsRef.current.backend,
        paused: false,
        asleep: false,
        notes: currentNotes,
      })

      await afterFirstPaint()
      if (cancelled) {
        return
      }
      if (!webglAvailable()) {
        setPartial({ status: 'no-webgl' })
        pushNotes(standingNote(currentNotes, 'WebGL unavailable — showing the static hero.'))
        return
      }

      // Lazy-motion exception to static imports (playbook rule 9):
      // three + animejs load here, after first paint, with honest
      // fallbacks on failure.
      try {
        // Side-effect entry: registers anime's three.js adapters.
        await import('animejs/adapters/three')
      } catch {
        // Adapters are an enhancement; the core timeline still runs.
      }
      const [sceneModule, animeModule] = await Promise.all([
        import('./scene').catch((): null => null),
        import('animejs').catch((): null => null),
      ])
      if (cancelled) {
        return
      }
      if (!sceneModule || !animeModule) {
        setPartial({ status: 'failed' })
        pushNotes(
          standingNote(currentNotes, 'Motion libraries failed to load — showing the static hero.'),
        )
        return
      }
      const { createShowcaseScene, SceneWebGLUnavailableError } = sceneModule
      const anime = animeModule

      // Mutable-run state declared before createShowcaseScene so
      // the context callbacks (which can fire during the await)
      // never touch a not-yet-initialised binding.
      let activeScene: SceneRig | null = null
      // Full restored repaint (setCubes + update + projectLabels),
      // wired once `projectLabels`/`paintStill` exist below; the
      // context callback fires through this holder so it never
      // touches a not-yet-initialised binding.
      let restoredRepaint: (() => void) | null = null
      // projectLabels wired beside restoredRepaint (same late-binding
      // reason): positioned again after the ready commit mounts labels.
      let deferredProjectLabels: (() => void) | null = null
      // Restore seen before `restoredRepaint` is wired (e.g. during
      // the `createShowcaseScene` await, when `activeScene` is
      // still null or labels/cubes are not yet repaintable):
      // deferred and replayed through the full repaint below,
      // never a bare `update()` that leaves stale cubes/labels.
      let restorePending = false
      let contextLost = false
      // Hoisted above createShowcaseScene: the context callbacks
      // mutate these and can fire during its await, before the
      // frame-loop wiring below runs.
      let asleep = false
      let lastInputAt = performance.now()
      // Wake input during the async import/compile window:
      // register a minimal early listener now (removed once the
      // full wake wiring below replaces it) so interaction while
      // loading counts as activity instead of letting a freshly
      // created scene sleep immediately on return.
      const EARLY_WAKE_EVENTS = [
        'scroll',
        'wheel',
        'pointermove',
        'pointerdown',
        'touchstart',
        'touchmove',
        'keydown',
      ] as const
      const onEarlyWakeInput = (): void => {
        lastInputAt = performance.now()
      }
      removeEarlyWakeInput = (): void => {
        for (const type of EARLY_WAKE_EVENTS) {
          window.removeEventListener(type, onEarlyWakeInput)
        }
      }
      for (const type of EARLY_WAKE_EVENTS) {
        window.addEventListener(type, onEarlyWakeInput, { passive: true })
      }
      let startFrameLoop: (() => void) | null = null
      // Shared clock origin (assigned where the frame loop starts):
      // context-restore repaints must use the same relative base as
      // the loop, or update() derives a page-age dt spike.
      let clockStart = performance.now()
      let scrubShown = 0
      // Deferred restore repaint: double-rAF so React has committed
      // the `ready` labels/reticle before projectLabels reads them.
      // Resize runs inside the deferred callback immediately before
      // the repaint that redraws it; a loss landing first flips
      // `contextLost` and the attempt re-defers instead of leaving
      // a cleared canvas under a ready status.
      const scheduleRestoredRepaint = (): void => {
        cancelAnimationFrame(restoreRaf)
        restoreRaf = requestAnimationFrame(() => {
          restoreRaf = requestAnimationFrame(() => {
            restoreRaf = 0
            if (cancelled) {
              return
            }
            if (contextLost || !activeScene || !restoredRepaint) {
              // A re-loss raced the repaint: stay on the fallback
              // (never a cleared canvas under `ready`); the next
              // restore — or the frame loop's restorePending
              // replay — reschedules this repaint.
              restorePending = true
              setPartial({ status: 'no-webgl' })
              return
            }
            restorePending = false
            activeScene.resize()
            restoredRepaint()
            // Ready only now that pixels are drawn; labels mount on
            // this commit, so position them once it lands.
            setPartial({ status: 'ready' })
            restoreRaf = requestAnimationFrame(() => {
              restoreRaf = requestAnimationFrame(() => {
                restoreRaf = 0
                if (!cancelled && !contextLost) {
                  deferredProjectLabels?.()
                }
              })
            })
          })
        })
      }
      let next: SceneRig | null = null
      try {
        next = await createShowcaseScene(canvas, {
          cubeCount,
          reducedMotion,
          onContextLost: () => {
            contextLost = true
            asleep = false
            lastInputAt = performance.now()
            setPartial({ status: 'no-webgl', asleep: false })
          },
          onContextRestored: () => {
            contextLost = false
            asleep = false
            lastInputAt = performance.now()
            // Never flip to ready or resize/repaint synchronously:
            // ready is set inside the deferred callback only after
            // the repaint draws, so no frame shows a cleared
            // canvas under a ready status.
            scheduleRestoredRepaint()
            startFrameLoop?.()
          },
        })
      } catch (error) {
        removeEarlyWakeInput?.()
        setPartial({
          status: error instanceof SceneWebGLUnavailableError ? 'no-webgl' : 'failed',
        })
        pushNotes(
          standingNote(currentNotes, 'WebGL renderer failed to start — showing the static hero.'),
        )
        return
      }
      if (next === null) {
        removeEarlyWakeInput?.()
        setPartial({ status: 'failed' })
        pushNotes(
          standingNote(currentNotes, 'WebGL renderer failed to start — showing the static hero.'),
        )
        return
      }
      removeEarlyWakeInput?.()
      if (cancelled) {
        // Unmounted while creation was in flight: dispose the new
        // scene without ever publishing it to sceneRef, so this
        // teardown cannot clobber a remount's scene.
        next.dispose()
        return
      }
      scene = next
      activeScene = next
      sceneRef.current = next
      const active = scene
      if (contextLost) {
        // Lost during creation: keep the no-webgl fallback. The
        // restore callback flips to ready and repaints on return.
        restorePending = true
      } else {
        setPartial({ status: 'ready' })
      }

      // DOM labels follow the rig anchors: project (no layout
      // reads), move by transform only, heights cached (Spectrum
      // stage-label pattern). Runs after every painted frame.
      const projectLabels = (): void => {
        for (const point of active.projectAnchors()) {
          const el = labelRefs.current.get(point.key)
          if (!el) {
            continue
          }
          // Re-measure every pass (4 labels; transforms don't
          // dirty layout, so this stays cheap): a webfont swap
          // or class change after first paint must not leave a
          // stale height/2 offset for the whole session.
          const height = el.offsetHeight || labelHeightsRef.current.get(point.key) || 16
          labelHeightsRef.current.set(point.key, height)
          el.style.opacity = point.front ? '1' : '0'
          el.style.transform = `translate3d(${point.x}px, ${point.y - height / 2 - 10}px, 0) translateX(-50%)`
        }
      }
      deferredProjectLabels = projectLabels

      // The reduced-motion still: one painted frame, no loop. The
      // scene's resize clears the drawing buffer without rendering,
      // and update() renders nothing while the document is hidden
      // — so the still is repainted on resize and on visibility
      // return, or either one leaves a blank canvas behind.
      const paintStill = (): void => {
        // Settle-before-paint (F-20): no beats run under reduced
        // motion, so the field is settled onto the applied
        // formation's targets before the one paint — the still
        // shows the formation the HUD reports, not the initial
        // orbit positions. Idempotent across repaints (resize,
        // visibility return).
        field.settle()
        active.setCubes(field.currentState, 0)
        active.settleIntro()
        active.update(0.5, 0)
        projectLabels()
      }

      // Context restore must repaint cubes + labels, not just
      // `update`: with beats paused/idle a bare update would leave
      // pre-loss matrices and DOM labels on the restored canvas.
      restoredRepaint = (): void => {
        if (reducedMotion) {
          paintStill()
          return
        }
        const timeSec = (performance.now() - clockStart) / 1000
        active.setCubes(field.currentState, timeSec)
        active.update(scrubShown, timeSec)
        projectLabels()
      }

      // Scroll-scrubbed spine timeline: one tween, sampled per frame.
      const scrubState = { v: 0 }
      const timeline = anime.createTimeline({ autoplay: false })
      timeline.add(scrubState, { v: 1, duration: 1000, ease: 'linear' })
      timelineHandle = timeline as unknown as { pause: () => void; revert?: () => void }

      // Layout cached once, re-read on resize — never per frame.
      let top = 0
      let range = 1
      const measure = (): void => {
        const rect = section.getBoundingClientRect()
        const scrollY = window.scrollY || window.pageYOffset
        top = rect.top + scrollY
        range = Math.max(1, rect.height - window.innerHeight)
      }
      measure()

      // Starts at -1, not 0: the first applyFormation call (the
      // startup applyScrub below) must APPLY the sequence's first
      // formation — with 0, a custom sequence whose first entry is
      // not the field's 'orbit' default would never be applied (nor
      // reported via onFormationChange) until the scroll crossed
      // into the second formation.
      let formationIndex = -1
      const applyFormation = (progress: number): void => {
        if (formations.length === 0) {
          return
        }
        const index = Math.min(
          formations.length - 1,
          Math.floor(Math.max(0, Math.min(1, progress)) * formations.length),
        )
        if (index !== formationIndex) {
          formationIndex = index
          const name = formations[index] as FormationName
          field.setFormation(name)
          formationCallbackRef.current?.(name, index)
        }
      }

      // Scrub smoothing (playbook onScroll `sync`): scroll events
      // only record the target; the frame loop eases the shown
      // value toward it, so the spine never jumps with raw scroll.
      let scrubTarget = 0
      let scrubQueued = false
      // Canvas rect for hover geometry: read on pointerenter,
      // resize and scroll (the sticky stage moves with scroll) —
      // never per pointermove.
      let canvasRect: DOMRect | null = null
      let canvasRectScrollY = -1
      const refreshCanvasRect = (): void => {
        canvasRect = canvas.getBoundingClientRect()
        canvasRectScrollY = window.scrollY || window.pageYOffset
      }
      const applyScrub = (): void => {
        scrubQueued = false
        if (cancelled) {
          // Queued before unmount: never touch the field or fire
          // the parent's onFormationChange after teardown.
          return
        }
        refreshCanvasRect()
        if (reducedMotion) {
          // No scrub under reduced motion — but the sequence's
          // first formation still applies (field state +
          // onFormationChange), so the still frame and the HUD agree
          // with the formations prop instead of silently staying on
          // the field's orbit default.
          applyFormation(0)
          return
        }
        const y = window.scrollY || window.pageYOffset
        scrubTarget = Math.max(0, Math.min(1, (y - top) / range))
      }
      onScroll = () => {
        // Synchronous rect refresh: pointermoves ahead of the
        // queued applyScrub rAF must not read the pre-scroll rect.
        refreshCanvasRect()
        if (!scrubQueued) {
          scrubQueued = true
          scrubRaf = requestAnimationFrame(() => {
            scrubRaf = 0
            applyScrub()
          })
        }
      }
      window.addEventListener('scroll', onScroll, { passive: true })
      applyScrub()

      // Reticle: follows the pointer over the canvas only, on
      // fine pointers, never under reduced motion (Spectrum
      // setupPointer gating). Coords are the picked field point.
      // The reticle DOM renders only in the ready state, which
      // React may not have committed when this wiring runs — so
      // resolve it lazily on first hover, and re-resolve if a
      // context-loss cycle remounts it.
      let reticleEl: HTMLDivElement | null = null
      let reticleCoordsEl: HTMLElement | null = null
      const resolveReticle = (): boolean => {
        if (reticleEl && !reticleEl.isConnected) {
          reticleEl = null
          reticleCoordsEl = null
        }
        if (!reticleEl) {
          reticleEl = reticleRef.current
        }
        if (reticleEl && !reticleCoordsEl) {
          reticleCoordsEl = reticleEl.querySelector<HTMLElement>('[data-reticle-coords]')
        }
        return reticleEl !== null && reticleCoordsEl !== null
      }
      let finePointer =
        !reducedMotion && window.matchMedia('(hover: hover) and (pointer: fine)').matches
      onCanvasEnter = (): void => {
        refreshCanvasRect()
        resolveReticle()
      }
      let pendingReticle: {
        nx: number
        ny: number
        clientX: number
        clientY: number
        rect: DOMRect
      } | null = null
      onCanvasLeave = (): void => {
        pendingReticle = null
        cancelAnimationFrame(reticleRaf)
        reticleRaf = 0
        if (reticleEl) {
          reticleEl.style.visibility = 'hidden'
        }
      }
      canvas.addEventListener('pointerenter', onCanvasEnter)
      canvas.addEventListener('pointerleave', onCanvasLeave)

      onPointer = (event: PointerEvent) => {
        if (!canvasRect || (window.scrollY || window.pageYOffset) !== canvasRectScrollY) {
          refreshCanvasRect()
        }
        const rect = canvasRect
        if (!rect || rect.width === 0 || rect.height === 0) {
          return
        }
        const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1
        const ny = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
        active.setPointer(nx, ny)
        if (!finePointer || contextLost) {
          return
        }
        // Coalesce picks to one per frame: pickFieldPoint allocates
        // and raycasts, so per-pointermove work at 100+ Hz is churn.
        // Skipped entirely while asleep/paused/hidden/off-screen.
        pendingReticle = { nx, ny, clientX: event.clientX, clientY: event.clientY, rect }
        if (reticleRaf === 0) {
          reticleRaf = requestAnimationFrame(() => {
            reticleRaf = 0
            const pending = pendingReticle
            pendingReticle = null
            if (
              !pending ||
              cancelled ||
              contextLost ||
              asleep ||
              controlsRef.current.paused ||
              !visible ||
              document.hidden
            ) {
              // As onCanvasLeave: never leave a stale frozen
              // reticle over a sleeping/paused/hidden stage.
              if (reticleEl) {
                reticleEl.style.visibility = 'hidden'
              }
              return
            }
            if (!resolveReticle() || !reticleEl || !reticleCoordsEl) {
              return
            }
            // Fresh rect at paint time (layout may have shifted
            // since the pointermove): recompute NDC/inside-check
            // from the client coords instead of the stale pending rect.
            refreshCanvasRect()
            const r = canvasRect ?? pending.rect
            const nx = r.width === 0 ? pending.nx : ((pending.clientX - r.left) / r.width) * 2 - 1
            const ny =
              r.height === 0 ? pending.ny : -(((pending.clientY - r.top) / r.height) * 2 - 1)
            const inside =
              pending.clientX >= r.left &&
              pending.clientX <= r.right &&
              pending.clientY >= r.top &&
              pending.clientY <= r.bottom
            reticleEl.style.visibility = inside ? 'visible' : 'hidden'
            if (inside) {
              const picked = active.pickFieldPoint(nx, ny)
              if (picked === null) {
                reticleEl.style.visibility = 'hidden'
              } else {
                reticleCoordsEl.textContent = `x ${picked[0].toFixed(2)} · z ${picked[2].toFixed(2)}`
                reticleEl.style.transform = `translate3d(${pending.clientX - r.left}px, ${pending.clientY - r.top}px, 0)`
              }
            }
          })
        }
      }
      window.addEventListener('pointermove', onPointer, { passive: true })

      onResize = () => {
        // Teardown race (PR #34 F-3): a resize that lands after
        // the effect cleanup must not re-enter the scene - the
        // same `cancelled` gate the frame loop's beat callback
        // already honours.
        if (cancelled) {
          return
        }
        measure()
        refreshCanvasRect()
        labelHeightsRef.current.clear()
        active.resize()
        if (reducedMotion) {
          paintStill()
        } else if (controlsRef.current.paused) {
          // Paused + resize (SOTA-V04-05): resize() re-sizes the
          // renderer, which clears the drawing buffer, and the
          // paused frame loop renders nothing - the canvas would
          // sit on the clear colour until resume. Repaint the
          // frozen frame once; the field state does not advance
          // while paused, so this is the same frame, re-rendered.
          const timeSec = (performance.now() - clockStart) / 1000
          active.setCubes(field.currentState, timeSec)
          active.update(scrubState.v, timeSec)
          projectLabels()
        }
      }
      window.addEventListener('resize', onResize)

      // Always registered (not reduced-only): becoming visible
      // restarts a loop the frame guard stopped while hidden.
      onVisibility = () => {
        if (!document.hidden) {
          if (reducedMotion) {
            paintStill()
          } else {
            startFrameLoop?.()
          }
        }
      }
      document.addEventListener('visibilitychange', onVisibility)

      observer = new IntersectionObserver(
        (entries) => {
          visible = entries.some((entry) => entry.isIntersecting)
          if (visible) {
            startFrameLoop?.()
          }
        },
        { threshold: 0 },
      )
      observer.observe(section)

      // Idle sleep (playbook 08 recipe): after 6s without any
      // input the loop stops beating and rendering; any wake
      // input (scroll, pointer, key) resumes it. The check ticks
      // every second because resuming animations also count as
      // activity in the original recipe. Form-submit hold is not
      // ported: no stage animation is driven by form submits here.
      onWakeInput = (): void => {
        lastInputAt = performance.now()
        if (asleep) {
          asleep = false
          setPartial({ asleep: false })
          startFrameLoop?.()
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
      ] as const
      for (const type of WAKE_EVENTS) {
        window.addEventListener(type, onWakeInput, { passive: true })
      }
      // The idle clock starts when the stage is live: the async
      // import/compile/WebGL-setup window before this point is not
      // user idleness. Without this, a slow first load (>6s on a
      // busy device) slept the stage immediately at `ready`, dropped
      // the in-flight first beat, and froze the HUD until new input
      // (SPE-51279 browser-proof finding).
      lastInputAt = performance.now()
      idleTimer = window.setInterval(() => {
        if (document.hidden || controlsRef.current.paused) {
          // Interest counted as activity during the gap, so
          // returning does not sleep immediately on stale input age.
          lastInputAt = performance.now()
          return
        }
        if (reducedMotion || cancelled || asleep) {
          return
        }
        if (performance.now() - lastInputAt > 6000) {
          asleep = true
          setPartial({ asleep: true })
          pendingReticle = null
          cancelAnimationFrame(reticleRaf)
          reticleRaf = 0
          const reticle = reticleEl ?? reticleRef.current
          if (reticle) {
            reticle.style.visibility = 'hidden'
          }
        }
      }, 1000)

      clockStart = performance.now()
      let beatPending = false
      let beatFailureNoted = false
      // B-5: a throwing frame must not repeat forever under a
      // 'ready' status. The first render throw demotes the stage
      // to 'failed' with a HUD note and stops the loop.
      let renderFailureNoted = false
      const noteRenderFailure = (error: unknown): void => {
        if (renderFailureNoted || cancelled) {
          return
        }
        renderFailureNoted = true
        cancelAnimationFrame(raf)
        raf = 0
        pushNotes(
          failureNote(
            currentNotes,
            `Stage render failed (${error instanceof Error ? error.message : String(error)}) — showing the static hero.`,
          ),
        )
        setPartial({ status: 'failed' })
      }

      const pushHud = (): void => {
        // SOTA-04 discipline: the HUD timer must not re-render while
        // paused, hidden, off-screen or idle-slept either.
        if (document.hidden || controlsRef.current.paused || !visible || asleep || contextLost) {
          return
        }
        setPartial({ telemetry: field.snapshot() })
      }
      hudTimer = window.setInterval(pushHud, 500)

      const frame = (): void => {
        raf = 0
        if (cancelled || asleep) {
          return
        }
        // Guard BEFORE scheduling: while hidden/off-screen/lost
        // the loop stops (raf stays 0) instead of spinning a
        // no-op rAF at display rate; visibility/observer/restore
        // callbacks restart it via startFrameLoop.
        if (!visible || document.hidden || contextLost) {
          return
        }
        raf = requestAnimationFrame(frame)
        try {
          // Replay a restore repaint deferred by a raced re-loss:
          // restoreRaf!==0 while one is already scheduled.
          if (
            restorePending &&
            activeScene &&
            (restoredRepaint as (() => void) | null) !== null &&
            restoreRaf === 0
          ) {
            scheduleRestoredRepaint()
          }
          const controls = controlsRef.current
          if (controls.paused) {
            // Frozen: no beats, no ambient advance — render nothing new.
            return
          }
          // Ease the shown scrub toward the scroll target, then
          // drive timeline + formation from the shown value.
          scrubShown += (scrubTarget - scrubShown) * 0.12
          if (Math.abs(scrubTarget - scrubShown) < 0.0005) {
            scrubShown = scrubTarget
          }
          timeline.seek(scrubShown * 1000)
          applyFormation(scrubShown)
          scrubState.v = scrubShown
          const timeSec = (performance.now() - clockStart) / 1000
          if (!beatPending) {
            beatPending = true
            const useBackend = workerMissing ? 'fallback' : controls.backend
            void field
              .request(useBackend)
              .then((beat) => {
                beatPending = false
                if (cancelled || beat.backend === 'dropped') {
                  return
                }
                // In-flight when sleep/pause/hide/loss began: drop it
                // rather than render and advance cubeClock while the
                // stage is supposed to be frozen; the next awake
                // frame issues a fresh beat.
                if (
                  asleep ||
                  controlsRef.current.paused ||
                  contextLost ||
                  document.hidden ||
                  !visible
                ) {
                  return
                }
                if (beatFailureNoted) {
                  // A successful beat clears ONLY the failure slot
                  // (F-21) — standing notes (low-power step-down,
                  // Workers unavailable) are still true and stay.
                  beatFailureNoted = false
                  pushNotes(recoveredNotes(currentNotes))
                }
                try {
                  active.setCubes(beat.state, timeSec)
                  active.update(scrubState.v, timeSec)
                  projectLabels()
                } catch (error) {
                  noteRenderFailure(error)
                }
              })
              .catch((error: unknown) => {
                beatPending = false
                if (
                  asleep ||
                  controlsRef.current.paused ||
                  contextLost ||
                  document.hidden ||
                  !visible
                ) {
                  return
                }
                beatFailureNoted = true
                pushNotes(
                  failureNote(
                    currentNotes,
                    `Cube beat failed (${error instanceof Error ? error.message : String(error)}) — keeping the last good frame.`,
                  ),
                )
                setPartial({ telemetry: field.snapshot() })
              })
          }
        } catch (error) {
          noteRenderFailure(error)
        }
      }

      startFrameLoop = (): void => {
        if (!cancelled && !reducedMotion && raf === 0) {
          raf = requestAnimationFrame(frame)
        }
      }

      // Replay a restore deferred during scene creation, now that
      // the full repaint exists and `clockStart` has been reset
      // above (same relative base as the frame loop).
      if (restorePending && !contextLost) {
        scheduleRestoredRepaint()
      }

      // B-9: live media-query changes. Reduced-motion and
      // fine-pointer were mount-time samples; subscribe so a
      // mid-visit change switches between the still and the frame
      // loop (and re-gates the reticle) instead of being ignored
      // until remount. (The scene rig's own reduced-motion gate
      // for bursts/pings stays creation-time; the mount-level
      // switch governs painting.)
      const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
      const fineQuery = window.matchMedia('(hover: hover) and (pointer: fine)')
      const onMediaChange = (): void => {
        finePointer = !reducedMotion && fineQuery.matches
        if (reducedQuery.matches === reducedMotion) {
          return
        }
        reducedMotion = reducedQuery.matches
        finePointer = !reducedMotion && fineQuery.matches
        setPartial({ reducedMotion })
        if (reducedMotion) {
          cancelAnimationFrame(raf)
          raf = 0
          paintStill()
        } else {
          startFrameLoop?.()
        }
      }
      reducedQuery.addEventListener('change', onMediaChange)
      fineQuery.addEventListener('change', onMediaChange)
      removeMediaListeners = (): void => {
        reducedQuery.removeEventListener('change', onMediaChange)
        fineQuery.removeEventListener('change', onMediaChange)
      }

      if (reducedMotion) {
        // One still frame: scrub and ambient stay off, physics idles.
        // Deferred double-rAF: React must commit the ready-state
        // label spans before projectLabels can position them.
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (!cancelled && !contextLost) {
              paintStill()
              // paintStill's projectLabels may have run before
              // React committed the ready labels (refs empty →
              // no-op): replay it after the commit, as the
              // restored-repaint path does, so initial
              // reduced-motion labels are positioned without
              // waiting for a resize/restore.
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  if (!cancelled && !contextLost) {
                    deferredProjectLabels?.()
                  }
                })
              })
            }
          })
        })
        pushHud()
      } else {
        raf = requestAnimationFrame(frame)
      }
    }

    void run().catch(() => {
      if (!cancelled) {
        setHud((prev) => (prev.status === 'ready' ? prev : { ...prev, status: 'failed' }))
      }
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      cancelAnimationFrame(restoreRaf)
      cancelAnimationFrame(reticleRaf)
      cancelAnimationFrame(scrubRaf)
      removeEarlyWakeInput?.()
      removeMediaListeners?.()
      if (timelineHandle) {
        try {
          timelineHandle.pause()
          if (typeof timelineHandle.revert === 'function') {
            timelineHandle.revert()
          }
        } catch {
          // Timeline already completed/reverted: pause above was
          // the best-effort stop; nothing else to release.
        }
        timelineHandle = null
      }
      window.clearInterval(hudTimer)
      window.clearInterval(idleTimer)
      observer?.disconnect()
      if (onScroll) {
        window.removeEventListener('scroll', onScroll)
      }
      if (onPointer) {
        window.removeEventListener('pointermove', onPointer)
      }
      if (onResize) {
        window.removeEventListener('resize', onResize)
      }
      if (onVisibility) {
        document.removeEventListener('visibilitychange', onVisibility)
      }
      if (onWakeInput) {
        const WAKE_EVENTS = [
          'scroll',
          'wheel',
          'pointermove',
          'pointerdown',
          'touchstart',
          'touchmove',
          'keydown',
        ] as const
        for (const type of WAKE_EVENTS) {
          window.removeEventListener(type, onWakeInput)
        }
      }
      const canvas = canvasRef.current
      if (canvas && onCanvasEnter) {
        canvas.removeEventListener('pointerenter', onCanvasEnter)
      }
      if (canvas && onCanvasLeave) {
        canvas.removeEventListener('pointerleave', onCanvasLeave)
      }
      // Clear the shared ref only if it still points at THIS
      // effect's scene — a remount may already have published its
      // own scene there.
      if (sceneRef.current === scene) {
        sceneRef.current = null
      }
      scene?.dispose()
      scene = null
      fieldRef.current = null
    }
  }, [])

  const toggleBackend = (): void => {
    const next: FieldBackend = controlsRef.current.backend === 'pool' ? 'fallback' : 'pool'
    controlsRef.current.backend = next
    setBackendState(next)
    setHud((prev) => ({ ...prev, backend: next }))
  }

  const togglePaused = (): void => {
    const next = !controlsRef.current.paused
    controlsRef.current.paused = next
    setPausedState(next)
    setHud((prev) => ({ ...prev, paused: next }))
  }

  const impulseFromCentre = (): void => {
    fieldRef.current?.impulse([0, 0, 0], 1)
  }

  const onCanvasClick = (event: React.MouseEvent<HTMLCanvasElement>): void => {
    const scene = sceneRef.current
    const field = fieldRef.current
    const canvas = canvasRef.current
    if (!scene || !field || !canvas) {
      return
    }
    if (!controlsLive(hud.status, hud.reducedMotion)) {
      // F-28: no beat loop runs in degraded states, so a queued
      // impulse could never apply — do not queue it.
      return
    }
    const rect = canvas.getBoundingClientRect()
    if (rect.width === 0) {
      return
    }
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1
    const ny = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
    const picked = scene.pickFieldPoint(nx, ny)
    if (picked !== null) {
      field.impulse(picked, 1)
    }
  }

  const telemetry = hud.telemetry
  const stats = telemetry?.poolStats ?? null
  const formation = telemetry?.formation ?? mountFormations[0] ?? 'orbit'
  const morph = telemetry?.morph ?? 1

  // Degraded modes (no WebGL, failed start, reduced motion) never
  // scrub, so the tall pin would be a long frozen scroll — the
  // static modifier collapses the section to a compact stage.
  const isStatic = hud.status === 'no-webgl' || hud.status === 'failed' || hud.reducedMotion
  // F-24: where no beat loop runs (loading, no-webgl, failed,
  // reduced motion) the controls can have no effect — disabled,
  // never dead-but-enabled.
  const controlsEnabled = controlsLive(hud.status, hud.reducedMotion)
  const sectionClass = ['showcase-scene', isStatic ? 'showcase-scene--static' : null, className]
    .filter(Boolean)
    .join(' ')
  return (
    <section ref={sectionRef} className={sectionClass} aria-label="Katalyst showcase scene">
      <div className="showcase-sticky">
        <div className="showcase-stage">
          <div aria-hidden="true">
            <canvas ref={canvasRef} className="showcase-canvas" onClick={onCanvasClick} />
          </div>
          {hud.status === 'ready' ? (
            <>
              <div className="showcase-labels" aria-hidden="true" data-nosnippet>
                {SCENE_LABELS.map((label) => (
                  <span
                    key={label.key}
                    ref={(el) => {
                      if (el) {
                        labelRefs.current.set(label.key, el)
                      } else {
                        labelRefs.current.delete(label.key)
                      }
                    }}
                    className="stage-label"
                    data-label={label.key}
                  >
                    <i />
                    {label.text}
                  </span>
                ))}
              </div>
              <div ref={reticleRef} className="showcase-reticle" aria-hidden="true">
                <span className="reticle-frame">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
                <span className="reticle-tag">
                  <span data-reticle-coords>x 0.00 · z 0.00</span>
                  <span>click to ping</span>
                </span>
              </div>
            </>
          ) : null}
          {overlay ? <div className="showcase-overlay">{overlay}</div> : null}
          {hud.status !== 'ready' ? (
            <div className="showcase-static" role="status">
              <p className="showcase-static-title">Katalyst Engine</p>
              {hud.status === 'loading' ? (
                <p>The interactive 3D stage appears here when it loads.</p>
              ) : null}
              {hud.status === 'no-webgl' ? (
                <p>
                  WebGL is unavailable here — this static hero is the fallback. All content on this
                  page remains fully usable.
                </p>
              ) : null}
              {hud.status === 'failed' ? (
                <p>
                  {hud.notes.standing ??
                    'The 3D stage could not start — this static hero is the fallback.'}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="showcase-bar">
          <div className="showcase-controls">
            <button
              type="button"
              onClick={toggleBackend}
              disabled={!controlsEnabled || hud.workerMissing}
            >
              Backend: {backendLabel(backend)}
            </button>
            <button type="button" onClick={togglePaused} disabled={!controlsEnabled}>
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button type="button" onClick={impulseFromCentre} disabled={!controlsEnabled}>
              Impulse
            </button>
          </div>
          <dl className="showcase-hud">
            <div>
              <dt>cubes</dt>
              <dd data-testid="scene-cubes">
                {hud.cubeCount.toLocaleString()} × {telemetry?.steps ?? 4} steps
              </dd>
            </div>
            <div>
              <dt>last beat</dt>
              <dd>
                <span data-testid="scene-step-ms">{formatStepMs(telemetry?.lastDurationMs)}</span>
                {' · '}
                <span data-testid="scene-backend">
                  {telemetry ? telemetry.lastBackend : 'none'}
                </span>
              </dd>
            </div>
            <div>
              <dt>threads</dt>
              <dd data-testid="scene-threads">{formatThreads(stats)}</dd>
            </div>
            <div>
              <dt>formation</dt>
              <dd data-testid="scene-formation">
                {formation}
                {morph < 1 ? ` · morphing ${Math.round(morph * 100)}%` : ''}
              </dd>
            </div>
            <div>
              <dt>pool</dt>
              <dd data-testid="scene-pool-stats">{formatPoolStats(stats)}</dd>
            </div>
            <div>
              <dt>impulses</dt>
              <dd data-testid="scene-impulses">{telemetry ? telemetry.impulses : '\u2014'}</dd>
            </div>
            <div>
              <dt>drops</dt>
              <dd>
                {telemetry
                  ? `stale ${telemetry.droppedStale} · queue-full ${telemetry.queueFull}`
                  : '—'}
              </dd>
            </div>
          </dl>
          {visibleNote(hud.notes) && hud.status === 'ready' ? (
            <p className="showcase-note">{visibleNote(hud.notes)}</p>
          ) : null}
          {hud.asleep && !hud.reducedMotion && hud.status === 'ready' ? (
            <p className="showcase-note">Idle — stage sleeping. Scroll or move to wake.</p>
          ) : null}
          {hud.reducedMotion && hud.status === 'ready' ? (
            <p className="showcase-note">
              Reduced motion: scroll scrub and ambient motion are off — one still frame, physics
              idle.
            </p>
          ) : null}
        </div>
      </div>
    </section>
  )
}

export default ShowcaseScene
