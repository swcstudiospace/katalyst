/**
 * Katalyst landing (Phase 3 showcase).
 *
 * Static content first: logo, Anybody wordmark, install command,
 * feature grid, docs links — all readable with JavaScript disabled.
 * The 3D `Engine` stage mounts below as a progressive enhancement;
 * it lazy-loads `three` + `animejs` after first paint and degrades to
 * a static hero without WebGL.
 */

import markUrl from '../assets/brand/mark-192.png'
import Engine from '../engine/Engine'

const features = [
  {
    title: 'Multithreading + named pools',
    body: 'One TypeScript contract over three backends — the native Rust pool, a Web Worker + WASM pool, and a main-thread fallback. Named pools via definePool / getPool route each kernel by measured evidence, not guesses.',
  },
  {
    title: 'No-Vite, EMP + Rspack',
    body: 'Development and production builds on EMP with Rspack — fast cold starts, module federation, and analyzable bundles without a Vite layer.',
  },
  {
    title: 'TanStack, Rstack, Vercel ecosystems',
    body: 'Router, Query, Form, Table and Virtual from TanStack, Rsbuild-powered tooling, and Vercel AI SDK compatibility — composed, not forked.',
  },
  {
    title: 'Deno-native workflow',
    body: 'Scaffolding, proof scripts and gates run under Deno with explicit permissions. TypeScript only, end to end.',
  },
]

export default function HomePage() {
  return (
    <div className="landing">
      <header className="landing-hero landing-enter">
        <img src={markUrl} alt="Katalyst logo" width={72} height={72} className="landing-mark" />
        <h1 className="landing-wordmark">__KATALYST_NAME__</h1>
        <h1 className="landing-title">The engine under the framework</h1>
        <p className="landing-tagline">
          A no-Vite React framework on EMP + Rspack, running on Deno — with real pooled compute
          driving the stage below.
        </p>
        <p className="landing-install">
          <code className="mono">npm create @swcstudio/katalyst my-app</code>
        </p>
      </header>

      <Engine />

      <section className="landing-grid" aria-label="Framework features">
        {features.map((feature) => (
          <article key={feature.title} className="landing-card">
            <h2>{feature.title}</h2>
            <p>{feature.body}</p>
          </article>
        ))}
      </section>

      <nav className="landing-docs" aria-label="Documentation">
        <a href="/showcase">Component showcase</a>
        <a href="/multithreading">Multithreading demo</a>
        <a href="/about">About the project</a>
      </nav>
    </div>
  )
}
