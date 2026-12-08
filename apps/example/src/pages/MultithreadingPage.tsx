import { type UseKatalystResult, useKatalyst } from '@swcstudio/react/multithreading'
import { useMemo } from 'react'

/**
 * Multithreading demo (SPE-46120).
 *
 * Runs two kernels through `useKatalyst` on the app-wide shared
 * pool: a heavy 1M-element sort (which the auto-router sends to
 * the pool past the benchmarked crossover band — see
 * .planning/research/MULTITHREADING-BENCH.md) and a light map
 * (which stays on the cheapest correct path). Each section shows
 * the executing backend and the measured duration.
 */

function makeData(length: number, seed: number): Float64Array {
  let state = seed >>> 0
  const out = new Float64Array(length)
  for (let i = 0; i < length; i++) {
    state = (state * 1664525 + 1013904223) >>> 0
    out[i] = (state % 2001) - 1000
  }
  return out
}

function checksum(data: Float64Array | Int32Array): string {
  let acc = 0
  for (let i = 0; i < data.length; i += 997) {
    acc += data[i] as number
  }
  return acc.toFixed(3)
}

function RunSection({
  title,
  kernelId,
  elements,
  run,
}: {
  title: string
  kernelId: string
  elements: number
  run: UseKatalystResult
}) {
  return (
    <article>
      <h2>{title}</h2>
      <p>
        kernel <code>{kernelId}</code> over {elements.toLocaleString()} elements
      </p>
      <p>status: {run.status}</p>
      {run.status === 'pending' ? <p>progress: {(run.progress * 100).toFixed(0)}%</p> : null}
      {run.status === 'success' ? (
        <p>
          backend: {run.backend} · duration: {run.durationMs?.toFixed(1)} ms · result checksum:{' '}
          {checksum(run.data as Float64Array)}
        </p>
      ) : null}
      {run.status === 'error' ? <p>error: {run.error.message}</p> : null}
      <button
        type="button"
        className="bg-katalyst px-4 py-1 text-white transition-colors duration-ui hover:bg-katalyst-accent"
        onClick={run.run}
        disabled={run.status === 'pending'}
      >
        Re-run
      </button>
    </article>
  )
}

export default function MultithreadingPage() {
  const sortData = useMemo(() => makeData(1_000_000, 7), [])
  const mapData = useMemo(() => makeData(100_003, 13), [])
  const sortRun = useKatalyst('sort.asc', sortData)
  const mapRun = useKatalyst('map.square', mapData)

  return (
    <section>
      <h1>Multithreading</h1>
      <p>
        The same kernel crate runs behind one TypeScript interface on three backends — the native
        Rust pool (server), a Web Worker pool over WASM (browser), and a pure-TS main-thread
        fallback. Auto-routing follows the Phase 4 benchmark evidence: heavy sorts go to the pool
        past the measured crossover; light streaming kernels stay on the cheapest correct path.
      </p>
      <RunSection title="Heavy sort" kernelId="sort.asc" elements={sortData.length} run={sortRun} />
      <RunSection title="Light map" kernelId="map.square" elements={mapData.length} run={mapRun} />
    </section>
  )
}
