/**
 * Engine mount: the Phase 3 showcase stage.
 *
 * The canvas is an enhancement — the landing content around it renders
 * with or without JavaScript, and the hero entrance is pure CSS. `three`
 * and `animejs` are only ever touched inside the dynamic imports below,
 * which run after first paint (double-rAF + idle), per the
 * motion-playbook first-paint rule.
 *
 * - Scroll scrubs an anime timeline (`seek`, never play-on-enter) that
 *   drives the scene spine; layout is read once and cached, re-read on
 *   resize — never per frame.
 * - Pointer lean is smoothed inline (spring-damper), no per-move
 *   animation objects.
 * - Particle beats run through the coalescing `FieldScheduler`: stale
 *   beats drop, `QueueFull` surfaces as HUD telemetry, never a freeze.
 * - HUD shows measured numbers only: pool `stats()`, beat timings,
 *   drop counters, scene instance counts.
 *
 * Honest fallbacks: no WebGL → static branded hero; no Worker →
 * main-thread note + forced fallback; reduced motion → one still
 * frame, no scrub or ambient.
 */

import { useEffect, useRef, useState } from 'react'
import {
  ENGINE_POOL_NAME,
  FIELD_PARTICLES,
  FIELD_STEPS,
  type FieldBackend,
  FieldScheduler,
  type FieldTelemetry,
  makeInitialField,
} from './particleField'
import type { EngineScene } from './scene'

type EngineStatus = 'loading' | 'ready' | 'no-webgl' | 'failed'

function webglAvailable(canvas: HTMLCanvasElement): boolean {
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null
  try {
    gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
  } catch {
    return false
  }
  if (gl === null) {
    return false
  }
  // Real capability probe: three r186 WebGLRenderer dereferences
  // gl.getShaderPrecisionFormat(...).precision in getMaxPrecision, which
  // returns null on degraded drivers even when getContext succeeds. Probe
  // the same single canvas context (no second context) and mirror three's
  // highp → mediump fallback: at least one tier needs both shader formats.
  try {
    const tiers = [gl.HIGH_FLOAT, gl.MEDIUM_FLOAT] as const
    const stages = [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER] as const
    for (const precision of tiers) {
      let tierOk = true
      for (const stage of stages) {
        const format = gl.getShaderPrecisionFormat(stage, precision)
        if (format === null || typeof format.precision !== 'number') {
          tierOk = false
          break
        }
      }
      if (tierOk) {
        // Live context is reused by the scene; do not lose it here.
        return true
      }
    }
  } catch {
    // Fall through to release + unavailable.
  }
  try {
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    // Release is best-effort; availability already failed.
  }
  return false
}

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

export interface EngineHud {
  status: EngineStatus
  backend: FieldBackend
  paused: boolean
  workerMissing: boolean
  reducedMotion: boolean
  threeAdapters: boolean
  note: string | null
  telemetry: FieldTelemetry | null
  sceneCounts: { cubes: number; spikes: number; rotorSegments: number; particles: number } | null
}

export default function Engine() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const sectionRef = useRef<HTMLElement | null>(null)
  const [hud, setHud] = useState<EngineHud>({
    status: 'loading',
    backend: 'pool',
    paused: false,
    workerMissing: false,
    reducedMotion: false,
    threeAdapters: false,
    note: null,
    telemetry: null,
    sceneCounts: null,
  })
  const controlsRef = useRef({ backend: 'pool' as FieldBackend, paused: false })
  const [backend, setBackendState] = useState<FieldBackend>('pool')
  const [paused, setPausedState] = useState(false)

  useEffect(() => {
    let cancelled = false
    let scene: EngineScene | null = null
    let raf = 0
    let observer: IntersectionObserver | null = null
    let onScroll: (() => void) | null = null
    let onPointer: ((event: PointerEvent) => void) | null = null
    let onResize: (() => void) | null = null
    let visible = true
    const scheduler = new FieldScheduler()
    let field = makeInitialField(FIELD_PARTICLES)
    let hudTimer = 0

    const setPartial = (part: Partial<EngineHud>): void => {
      if (!cancelled) {
        setHud((prev) => ({ ...prev, ...part }))
      }
    }

    const run = async (): Promise<void> => {
      const canvas = canvasRef.current
      const section = sectionRef.current
      if (!canvas || !section) {
        return
      }
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const workerMissing = typeof Worker === 'undefined'
      if (workerMissing) {
        controlsRef.current.backend = 'fallback'
        setBackendState('fallback')
      }
      setPartial({
        workerMissing,
        reducedMotion,
        backend: controlsRef.current.backend,
        paused: false,
        note: workerMissing ? 'Web Workers unavailable — running the main-thread fallback.' : null,
      })

      if (!webglAvailable(canvas)) {
        setPartial({ status: 'no-webgl' })
        return
      }

      await afterFirstPaint()
      if (cancelled) {
        return
      }

      // Lazy-motion exception to static imports: `three` + `animejs` must
      // not join the first-paint bundle (motion-playbook rule 9), so they
      // load here, after first paint, with honest fallbacks on failure.
      let adaptersOk = false
      try {
        // Side-effect entry: registers anime's three.js property adapters.
        await import('animejs/adapters/three')
        adaptersOk = true
      } catch {
        adaptersOk = false
      }
      const [sceneModule, animeModule] = await Promise.all([
        import('./scene').catch((): null => null),
        import('animejs').catch((): null => null),
      ])
      if (cancelled) {
        return
      }
      if (!sceneModule || !animeModule) {
        setPartial({
          status: 'failed',
          note: 'Motion libraries failed to load — showing the static hero.',
        })
        return
      }
      const { createEngineScene } = sceneModule
      const anime = animeModule
      setPartial({ threeAdapters: adaptersOk })

      let next: EngineScene | null = null
      try {
        next = await createEngineScene(canvas, FIELD_PARTICLES)
      } catch {
        setPartial({
          status: 'failed',
          note: 'WebGL renderer failed to start — showing the static hero.',
        })
        return
      }
      if (next === null) {
        setPartial({
          status: 'failed',
          note: 'WebGL renderer failed to start — showing the static hero.',
        })
        return
      }
      scene = next
      if (cancelled) {
        scene.dispose()
        scene = null
        return
      }
      const active = scene
      setPartial({ status: 'ready', sceneCounts: active.counts })

      // Scroll-scrubbed spine timeline: one tween, sampled per frame.
      const scrubState = { v: 0 }
      const timeline = anime.createTimeline({ autoplay: false })
      timeline.add(scrubState, { v: 1, duration: 1000, ease: 'linear' })

      // Layout cached once, re-read on resize — never per frame.
      let top = 0
      let range = 1
      const measure = (): void => {
        const rect = section.getBoundingClientRect()
        const scrollY = window.scrollY || window.pageYOffset
        top = rect.top + scrollY
        range = Math.max(1, rect.height - window.innerHeight * 0.75)
      }
      measure()

      let scrubQueued = false
      const applyScrub = (): void => {
        scrubQueued = false
        if (reducedMotion) {
          return
        }
        const y = window.scrollY || window.pageYOffset
        const progress = Math.max(0, Math.min(1, (y - top + window.innerHeight * 0.4) / range))
        timeline.seek(progress * 1000)
      }
      onScroll = () => {
        if (!scrubQueued) {
          scrubQueued = true
          requestAnimationFrame(applyScrub)
        }
      }
      window.addEventListener('scroll', onScroll, { passive: true })
      applyScrub()

      onPointer = (event: PointerEvent) => {
        const rect = canvas.getBoundingClientRect()
        if (rect.width === 0) {
          return
        }
        active.setPointer(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          -(((event.clientY - rect.top) / rect.height) * 2 - 1),
        )
      }
      window.addEventListener('pointermove', onPointer, { passive: true })

      onResize = () => {
        measure()
        active.resize()
      }
      window.addEventListener('resize', onResize)

      observer = new IntersectionObserver(
        (entries) => {
          visible = entries.some((entry) => entry.isIntersecting)
        },
        { threshold: 0 },
      )
      observer.observe(section)

      const clockStart = performance.now()
      let beatPending = false

      const pushHud = (): void => {
        // SOTA-04 (WS5 audit): the frame loop renders nothing while
        // paused, hidden or off-screen — the HUD timer must not
        // re-render every 500 ms in those states either.
        if (document.hidden || controlsRef.current.paused || !visible) {
          return
        }
        setPartial({ telemetry: scheduler.snapshot() })
      }
      hudTimer = window.setInterval(pushHud, 500)

      const frame = (): void => {
        raf = requestAnimationFrame(frame)
        if (!visible || document.hidden) {
          return
        }
        const controls = controlsRef.current
        const timeSec = reducedMotion ? 0 : (performance.now() - clockStart) / 1000
        if (controls.paused) {
          // Frozen: no beats, no ambient advance — render nothing new.
          return
        }
        if (!reducedMotion && !beatPending) {
          beatPending = true
          const snapshot = field
          const useBackend = workerMissing ? 'fallback' : controls.backend
          void scheduler
            .request(snapshot, useBackend)
            .then((beat) => {
              beatPending = false
              if (cancelled || beat.backend === 'dropped') {
                return
              }
              field = beat.state
              active.setParticles(field)
              active.update(scrubState.v, timeSec)
            })
            .catch((error: unknown) => {
              beatPending = false
              setPartial({
                note: `Particle beat failed (${error instanceof Error ? error.message : String(error)}) — keeping the last good frame.`,
                telemetry: scheduler.snapshot(),
              })
            })
        } else if (reducedMotion) {
          active.update(0.5, 0)
        }
      }

      if (reducedMotion) {
        // One still frame: scrub and ambient stay off.
        active.setParticles(field)
        active.update(0.5, 0)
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
      window.clearInterval(hudTimer)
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
      scene?.dispose()
      scene = null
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

  const telemetry = hud.telemetry
  const stats = telemetry?.poolStats ?? null

  return (
    <section ref={sectionRef} className="engine" aria-label="Katalyst engine showcase">
      <div className="engine-stage">
        <div aria-hidden="true">
          <canvas ref={canvasRef} className="engine-canvas" />
        </div>
        {hud.status !== 'ready' ? (
          <div className="engine-static" role="status">
            <p className="engine-static-title">Katalyst Engine</p>
            {hud.status === 'loading' ? <p>Preparing the 3D stage…</p> : null}
            {hud.status === 'no-webgl' ? (
              <p>
                WebGL is unavailable here — this static hero is the fallback. All content above
                remains fully usable.
              </p>
            ) : null}
            {hud.status === 'failed' ? (
              <p>
                {hud.note ?? 'The 3D stage could not start — this static hero is the fallback.'}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="engine-bar">
        <div className="engine-controls">
          <button type="button" onClick={toggleBackend} disabled={hud.workerMissing}>
            Backend: {backend === 'pool' ? `pool (${ENGINE_POOL_NAME})` : 'main-thread fallback'}
          </button>
          <button type="button" onClick={togglePaused}>
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>
        <dl className="engine-hud">
          <div>
            <dt>particles</dt>
            <dd>
              {FIELD_PARTICLES.toLocaleString()} × {FIELD_STEPS} steps
            </dd>
          </div>
          <div>
            <dt>last beat</dt>
            <dd>
              {telemetry
                ? `${telemetry.lastDurationMs.toFixed(1)} ms · ${telemetry.lastBackend}`
                : '—'}
            </dd>
          </div>
          <div>
            <dt>pool</dt>
            <dd>
              {stats
                ? `submitted ${stats.submitted} · completed ${stats.completed} · failed ${stats.failed} · active ${stats.active} · depth ${stats.queueDepth}`
                : 'not yet measured'}
            </dd>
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
        {hud.note ? <p className="engine-note">{hud.note}</p> : null}
        {hud.reducedMotion && hud.status === 'ready' ? (
          <p className="engine-note">
            Reduced motion: scroll scrub and ambient motion are off — one still frame.
          </p>
        ) : null}
        {!hud.threeAdapters && hud.status === 'ready' ? (
          <p className="engine-note">
            Anime three.js adapters unavailable — spine runs on the core timeline.
          </p>
        ) : null}
      </div>
    </section>
  )
}
