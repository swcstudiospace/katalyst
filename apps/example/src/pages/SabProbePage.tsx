import { closePool, definePool, getPool, hasPool } from '@swcstudio/multithreading'
import { useEffect, useState } from 'react'
import { FIELD_PARAMS, FIELD_PARTICLES, makeInitialField } from '../engine/particleField'

/**
 * SAB production-path probe (v0.3 Phase 5).
 *
 * Runs `physics.integrate` at the ENGINE-BENCH design point (100,000 × 4)
 * through a dedicated pool with `sharedArrayBuffer: true`, then reports
 * what actually happened: cross-origin isolation, the executing backend,
 * the result length, a sampled checksum and the measured duration.
 *
 * The worker backend honours the SAB opt-in only on cross-origin-isolated
 * pages (COOP/COEP — see apps/example/vercel.json and docs/hosting);
 * elsewhere it silently uses transferables. Both outcomes are honest
 * receipts: `sabUsed` says which transport the page could actually use.
 * The checksum is sampled identically to the multithreading demo so the
 * SAB and transferable routes can be compared byte-for-byte.
 */

const PROBE_POOL = 'sab-probe'

interface ProbeResult {
  status: 'pending' | 'success' | 'error'
  crossOriginIsolated: boolean
  sabUsed: boolean
  backend: string | null
  length: number | null
  checksum: string | null
  durationMs: number | null
  error: string | null
}

function checksum(data: Float64Array): string {
  let acc = 0
  for (let i = 0; i < data.length; i += 997) {
    acc += data[i] as number
  }
  return acc.toFixed(3)
}

export default function SabProbePage() {
  const [result, setResult] = useState<ProbeResult>({
    status: 'pending',
    crossOriginIsolated: false,
    sabUsed: false,
    backend: null,
    length: null,
    checksum: null,
    durationMs: null,
    error: null,
  })

  useEffect(() => {
    let cancelled = false
    const run = async (): Promise<void> => {
      const isolated = globalThis.crossOriginIsolated === true
      try {
        if (!hasPool(PROBE_POOL)) {
          definePool(PROBE_POOL, { backend: 'worker', sharedArrayBuffer: true, workerCount: 2 })
        }
        const pool = getPool(PROBE_POOL)
        const state = makeInitialField(FIELD_PARTICLES)
        const started = performance.now()
        const outcome = await pool.runDetailed('physics.integrate', state, {
          params: [
            FIELD_PARAMS.dt,
            FIELD_PARAMS.steps,
            FIELD_PARAMS.gravity,
            FIELD_PARAMS.damping,
            FIELD_PARAMS.attractor,
            FIELD_PARAMS.center[0],
            FIELD_PARAMS.center[1],
            FIELD_PARAMS.center[2],
            FIELD_PARAMS.bounds[0],
            FIELD_PARAMS.bounds[1],
            FIELD_PARAMS.restitution,
          ],
        })
        const durationMs = performance.now() - started
        const data = outcome.result as Float64Array
        if (!cancelled) {
          setResult({
            status: 'success',
            crossOriginIsolated: isolated,
            sabUsed: isolated && outcome.backend === 'worker',
            backend: outcome.backend,
            length: data.length,
            checksum: checksum(data),
            durationMs,
            error: null,
          })
        }
      } catch (error) {
        if (!cancelled) {
          setResult((prev) => ({
            ...prev,
            status: 'error',
            crossOriginIsolated: isolated,
            error: error instanceof Error ? error.message : String(error),
          }))
        }
      }
    }
    void run()
    return () => {
      cancelled = true
      if (hasPool(PROBE_POOL)) {
        void closePool(PROBE_POOL)
      }
    }
  }, [])

  return (
    <section>
      <h1>SAB probe</h1>
      <p>
        physics.integrate at {FIELD_PARTICLES.toLocaleString()} × {FIELD_PARAMS.steps} through a
        worker pool with sharedArrayBuffer: true. Under cross-origin isolation the payload travels
        as a SharedArrayBuffer; otherwise the backend uses transferables.
      </p>
      <article>
        <p>status: {result.status}</p>
        <p>crossOriginIsolated: {String(result.crossOriginIsolated)}</p>
        <p>sabUsed: {String(result.sabUsed)}</p>
        {result.status === 'success' ? (
          <p>
            backend: {result.backend} · duration: {result.durationMs?.toFixed(1)} ms · length:{' '}
            {result.length} · result checksum: {result.checksum}
          </p>
        ) : null}
        {result.status === 'error' ? <p>error: {result.error}</p> : null}
      </article>
    </section>
  )
}
