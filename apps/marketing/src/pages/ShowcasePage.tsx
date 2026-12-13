/**
 * Showcase (SPE-47637): the multithreading story with its
 * measurements and their provenance. Every figure comes from
 * `../data/numbers.ts`, which names the bench record behind it;
 * the page states the measurement basis (VPS host, medians,
 * SwiftShader browser evidence) instead of rounding the numbers
 * into slogans.
 */

import { CUBE_FIELD, ENGINE_BENCH, PARITY_CONTRACT_TESTS } from '../data/numbers'
import { useReveal } from '../lib/reveal'
import { useSeo } from '../lib/seo'

export default function ShowcasePage() {
  useReveal()
  useSeo({
    title: 'Showcase — Katalyst multithreading, measured',
    description:
      'The pooled-vs-fallback measurements behind Katalyst’s multithreading: ENGINE-BENCH at 100,000 particles and the cube-field bench that chose the scene counts, with provenance for every figure.',
    siteName: 'Katalyst',
  })
  const tier = CUBE_FIELD.marketingTier
  const shipped = CUBE_FIELD.defaultPage

  return (
    <div className="landing mkt-page">
      <header className="mkt-page-hero landing-enter">
        <p className="mkt-eyebrow">Showcase</p>
        <h1 className="landing-title">Multithreading, measured</h1>
        <p className="landing-tagline">
          Katalyst’s claim is not “fast” — it is a set of numbers, each produced by a bench that
          lives in the repo and can be re-run. This page is those numbers, with their instruments
          named.
        </p>
      </header>

      <section className="reveal" aria-labelledby="showcase-engine-title">
        <h2 id="showcase-engine-title" className="mkt-group-title">
          The engine bench
        </h2>
        <p className="mkt-group-intro">
          ENGINE-BENCH asks whether the pooled backend beats the main-thread fallback for{' '}
          <code className="mono">physics.integrate</code> — and at the design point of{' '}
          {ENGINE_BENCH.particles.toLocaleString()} particles × {ENGINE_BENCH.steps} steps, it does,
          on every backend. Per-call milliseconds, medians:
        </p>
        <table className="mkt-table">
          <thead>
            <tr>
              <th scope="col">Backend</th>
              <th scope="col">Per call</th>
              <th scope="col">Against fallback</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Main-thread fallback</td>
              <td>{ENGINE_BENCH.fallbackMs} ms</td>
              <td>—</td>
            </tr>
            <tr>
              <td>Native pool (napi, 4 threads)</td>
              <td>{ENGINE_BENCH.native4Ms} ms</td>
              <td>≈{(ENGINE_BENCH.fallbackMs / ENGINE_BENCH.native4Ms).toFixed(1)}× faster</td>
            </tr>
            <tr>
              <td>WASM kernel layer (the browser pool’s compute)</td>
              <td>{ENGINE_BENCH.wasmKernelMs} ms</td>
              <td>≈{(ENGINE_BENCH.fallbackMs / ENGINE_BENCH.wasmKernelMs).toFixed(1)}× faster</td>
            </tr>
          </tbody>
        </table>
        <p className="mkt-note">
          Instrument: <code className="mono">{ENGINE_BENCH.source}</code> — Criterion on the Rust
          side, a Node bench over the product backends, measured on the programme VPS (AMD EPYC
          9354P, 8 vCPU).
        </p>
      </section>

      <section className="reveal" aria-labelledby="showcase-cubes-title">
        <h2 id="showcase-cubes-title" className="mkt-group-title">
          The cube-field bench
        </h2>
        <p className="mkt-group-intro">
          The 3D scenes step a field of cube bodies through the same kernel. The cube-field bench
          chose the counts by the same rule — pooled must win decisively, or the count changes, not
          the claim. Shipped record, per beat:
        </p>
        <table className="mkt-table">
          <thead>
            <tr>
              <th scope="col">Surface</th>
              <th scope="col">Cubes × steps</th>
              <th scope="col">Pooled (WASM)</th>
              <th scope="col">Fallback</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Default page (apps/example)</td>
              <td>
                {shipped.cubes.toLocaleString()} × {shipped.steps}
              </td>
              <td>≈{shipped.wasmKernelMs} ms</td>
              <td>≈{shipped.fallbackMs} ms</td>
            </tr>
            <tr>
              <td>This site’s hero</td>
              <td>
                {tier.cubes.toLocaleString()} × {tier.steps}
              </td>
              <td>≈{tier.wasmKernelMs} ms</td>
              <td>≈{tier.fallbackMs} ms</td>
            </tr>
          </tbody>
        </table>
        <p className="mkt-note">
          Instrument: <code className="mono">{CUBE_FIELD.source}</code>. The scene package supports
          up to {CUBE_FIELD.supportedMax.toLocaleString()} cubes; the counts above are the ones the
          bench justifies.
        </p>
      </section>

      <section className="reveal" aria-labelledby="showcase-parity-title">
        <h2 id="showcase-parity-title" className="mkt-group-title">
          One contract, bitwise parity
        </h2>
        <p className="mkt-group-intro">
          The three backends are interchangeable because a contract suite holds them to it:{' '}
          {PARITY_CONTRACT_TESTS} contract tests assert bitwise-identical physics across the native
          pool, the Worker + WASM pool and the fallback. The browser path is transferables-based —
          no SharedArrayBuffer assumption — so the pool works on any static host, including this
          one.
        </p>
        <p className="mkt-note">
          Browser evidence in this repo is gathered under SwiftShader software rendering; the
          step-time figures above are kernel measurements, and no real-GPU frame rate is claimed
          anywhere on this site. The home page’s stage reports its own live measurements in its HUD
          — <a href="/">watch it there</a>.
        </p>
      </section>
    </div>
  )
}
