/**
 * Katalyst landing — the framework's default page (v0.4 Phase 3).
 *
 * Static content first: logo, Anybody wordmark, the single h1,
 * install command, feature grid, docs links — all readable with
 * JavaScript disabled. The showcase stage below the hero is a
 * progressive enhancement from `@swcstudio/scene`: a central 3D
 * object orbited by 16,000 physics cubes stepped through the named
 * pool `showcase-field`. Scrolling the tall stage morphs the field
 * through its formations; each formation carries a story caption.
 * The stage lazy-loads `three` + `animejs` after first paint and
 * degrades honestly (fallback backend, static hero, still frame).
 *
 * This page is also the create-katalyst template default — what
 * `npm create @swcstudio/katalyst` scaffolds is this composition.
 */

import type { FormationName } from '@swcstudio/scene'
import { ShowcaseScene } from '@swcstudio/scene/react'
import { Spotlight } from '@swcstudio/ui/aceternity/spotlight'
import { Bento } from '@swcstudio/ui/magic/bento'
import { Marquee } from '@swcstudio/ui/magic/marquee'
import { useEffect, useState } from 'react'
import markUrl from '../assets/brand/mark-192.png'

const formationStories: Record<FormationName, { title: string; body: string }> = {
  orbit: {
    title: 'A named pool does the work',
    body: 'Every cube on this stage is a physics body, integrated by the physics.integrate kernel through the named pool showcase-field. The HUD under the stage reports the pool’s own measured counters — not a script.',
  },
  ring: {
    title: 'Measured, not asserted',
    body: 'The cube count was chosen by benchmark: 16,000 cubes × 4 steps, where the pooled beat costs about 1–2 ms and the main-thread fallback about 3–4 ms. Toggle the backend under the stage and watch the measured step time move.',
  },
  grid: {
    title: 'One contract, three backends',
    body: 'Native Rust, Web Worker + WASM, and a main-thread fallback sit behind one TypeScript Pool contract with bitwise-identical physics. The formation changes; the numbers stay honest on every backend.',
  },
  scatter: {
    title: 'Full stack, one framework',
    body: 'Server template, validation, auth, database, storage, email, jobs, cache and i18n ship as framework code — the same stack this page was scaffolded from with create-katalyst.',
  },
}

const features = [
  {
    title: 'Multithreading + named pools',
    body: 'One TypeScript contract over three backends — the native Rust pool, a Web Worker + WASM pool, and a main-thread fallback. Named pools via definePool / getPool route each kernel by measured evidence, not guesses.',
  },
  {
    title: 'Full-stack capabilities',
    body: 'Auth and sessions, a typed database layer with migrations, storage, transactional email, background jobs, caching and i18n — shipped as framework packages with adapter contract tests, composed in the reference app.',
  },
  {
    title: 'Server template, proven',
    body: 'SSR and schema-validated server functions from the Start/Rsbuild template, proven over real HTTP under Node and Deno — the two runtimes of record.',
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

const bentoSpans = ['md', 'sm', 'sm', 'md', 'sm', 'md'] as const

const highlights = [
  'Multithreading + named pools',
  'EMP + Rspack, no Vite layer',
  'TanStack Router · Query · Form · Table · Virtual',
  'Full-stack capabilities, shipped as code',
  'Deno-native workflow',
  'Real pooled compute on stage',
]

/**
 * Scroll-reveal for the sections below the stage: JS arms the
 * hidden state (the `js-reveal` class on <html>) and an
 * IntersectionObserver reveals each section as it arrives. Without
 * JS — or under reduced motion — nothing is ever hidden.
 */
function useReveal(): void {
  useEffect(() => {
    const root = document.documentElement
    root.classList.add('js-reveal')
    const elements = Array.from(document.querySelectorAll('.reveal'))
    if (typeof IntersectionObserver === 'undefined') {
      for (const el of elements) {
        el.classList.add('is-visible')
      }
      return () => {
        root.classList.remove('js-reveal')
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible')
            observer.unobserve(entry.target)
          }
        }
      },
      { threshold: 0.15 },
    )
    for (const el of elements) {
      observer.observe(el)
    }
    return () => {
      observer.disconnect()
      root.classList.remove('js-reveal')
    }
  }, [])
}

export default function HomePage() {
  const [formation, setFormation] = useState<FormationName>('orbit')
  useReveal()
  const story = formationStories[formation]

  return (
    <div className="landing">
      <Spotlight spotlightSize={560} className="landing-spot">
        <header className="landing-hero landing-enter">
          <img src={markUrl} alt="Katalyst logo" width={72} height={72} className="landing-mark" />
          <p className="landing-wordmark">__KATALYST_NAME__</p>
          <h1 className="landing-title">The engine under the framework</h1>
          <p className="landing-tagline">
            A no-Vite React framework on EMP + Rspack, running on Deno — now full stack, with real
            pooled compute driving the stage below.
          </p>
          <p className="landing-install">
            <code className="mono">npm create @swcstudio/katalyst my-app</code>
          </p>
        </header>
      </Spotlight>

      <ShowcaseScene
        onFormationChange={(name) => setFormation(name)}
        overlay={
          <div className="landing-caption" key={formation}>
            <h2>{story.title}</h2>
            <p>{story.body}</p>
          </div>
        }
      />

      <div className="reveal">
        <Marquee
          ariaLabel="Ecosystem highlights"
          speed="slow"
          className="landing-marquee"
          items={highlights.map((highlight) => (
            <span key={highlight} className="mono landing-marquee-item">
              {highlight}
            </span>
          ))}
        />
      </div>

      <div className="reveal">
        <Bento
          ariaLabel="Framework features"
          className="landing-bento"
          items={features.map((feature, index) => ({
            title: feature.title,
            description: feature.body,
            span: bentoSpans[index % bentoSpans.length],
          }))}
        />
      </div>

      <nav className="landing-docs" aria-label="Documentation">
        <a href="/showcase">Component showcase</a>
        <a href="/multithreading">Multithreading demo</a>
        <a href="/about">About the project</a>
      </nav>
    </div>
  )
}
