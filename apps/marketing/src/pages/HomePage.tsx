/**
 * Marketing home (SPE-47637). Structure follows the
 * spectrumwebco-marketing landing rhythm — a spine hero, then
 * chapters with eyebrows, a signup chapter, and a final CTA — in
 * Katalyst's own charcoal + emerald scheme and Anybody type.
 *
 * Content first: the hero text and CTAs are the LCP; the
 * `@swcstudio/scene` stage lazy-loads after first paint. The hero
 * runs the scene package at the cube-field bench's marketing tier
 * (CUBE-FIELD-BENCH's low-power/marketing count — the pooled
 * beat against the fallback's, both in `CUBE_FIELD.marketingTier`),
 * not the default page's count.
 *
 * Every number on this page comes from `../data/numbers.ts`;
 * every capability statement from `../data/capabilities.ts` —
 * the claims sweep (SPE-47638) checks both modules.
 */

import type { FormationName } from '@swcstudio/scene'
import { ShowcaseScene } from '@swcstudio/scene/react'
import { Spotlight } from '@swcstudio/ui/aceternity/spotlight'
import { Bento } from '@swcstudio/ui/magic/bento'
import { Marquee } from '@swcstudio/ui/magic/marquee'
import { useState } from 'react'
import markUrl from '../assets/brand/mark-192.png'
import GitHubStats from '../components/GitHubStats'
import NotifyForm from '../components/NotifyForm'
import { CUBE_FIELD, ENGINE_BENCH, PARITY_CONTRACT_TESTS, VALIDATOR_BUNDLE } from '../data/numbers'
import { useReveal } from '../lib/reveal'
import { useSeo } from '../lib/seo'
import { CREATE_COMMAND, GITHUB_REPO_URL } from '../lib/site'

const formationStories: Record<FormationName, { title: string; body: string }> = {
  orbit: {
    title: 'A named pool does the work',
    body: `Every cube on this stage is a physics body, integrated by the physics.integrate kernel through the named pool showcase-field. The count — ${CUBE_FIELD.marketingTier.cubes.toLocaleString('en-AU')} — is the cube-field bench’s marketing tier, where the pooled beat measures ≈${CUBE_FIELD.marketingTier.wasmKernelMs} ms against the main-thread fallback’s ≈${CUBE_FIELD.marketingTier.fallbackMs} ms.`,
  },
  ring: {
    title: 'Measured, not asserted',
    body: 'The HUD under the stage reports the pool’s own counters and the measured step time of the last beat — the same numbers this repo’s browser proof asserts. Toggle the backend and watch the step time move.',
  },
  grid: {
    title: 'One contract, three backends',
    body: `Native Rust, Web Worker + WASM, and a main-thread fallback sit behind one TypeScript Pool contract with bitwise-identical physics — ${PARITY_CONTRACT_TESTS} contract tests hold the parity. The formation changes; the numbers stay honest on every backend.`,
  },
  scatter: {
    title: 'Full stack, one framework',
    body: 'Auth, database, storage, email, jobs, cache and i18n ship as framework packages with contract tests. This page is built with the same stack it describes.',
  },
}

const bentoItems = [
  {
    title: 'Multithreading + named pools',
    body: 'One TypeScript contract over three backends — native Rust, Web Worker + WASM, main-thread fallback. Named pools route each kernel by measured evidence.',
  },
  {
    title: 'Full-stack capabilities',
    body: 'Auth and sessions, a typed database layer with migrations, storage, transactional email, background jobs, caching and i18n — shipped as framework packages, composed in a reference app.',
  },
  {
    title: 'Server template, proven',
    body: 'SSR and schema-validated server functions from the TanStack Start on Rsbuild template, proven over real HTTP under Node and Deno.',
  },
  {
    title: `Validation, ${VALIDATOR_BUNDLE.valibotGzipBytes.toLocaleString('en-AU')} B gzip`,
    body: 'One Standard Schema surface for client, server and Deno — Valibot behind @swcstudio/validation, chosen on a four-criteria spike.',
  },
  {
    title: 'No-Vite, EMP + Rspack',
    body: 'Development and production builds on EMP with Rspack — module federation and analyzable bundles without a Vite layer, guarded in CI.',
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

export default function HomePage() {
  const [formation, setFormation] = useState<FormationName>('orbit')
  useReveal()
  useSeo({
    title: 'Katalyst — the full-stack React framework with real multithreading',
    description:
      'A no-Vite React framework on EMP + Rspack and Deno: a Rust-powered thread pool in the box, and auth, database, storage, email, jobs, cache and i18n shipped as framework code.',
    siteName: 'Katalyst',
  })
  const story = formationStories[formation]
  const tier = CUBE_FIELD.marketingTier

  return (
    <div className="landing">
      <Spotlight spotlightSize={560} className="landing-spot">
        <header className="landing-hero landing-enter">
          <img src={markUrl} alt="Katalyst logo" width={72} height={72} className="landing-mark" />
          <p className="landing-wordmark">Katalyst</p>
          <h1 className="landing-title">Full-stack React, real multithreading</h1>
          <p className="landing-tagline">
            A no-Vite React framework on EMP + Rspack, running on Deno — with a Rust-powered thread
            pool in the box, and every full-stack capability shipped as framework code, not a
            recipe.
          </p>
          <p className="landing-install">
            <code className="mono">{CREATE_COMMAND}</code>
          </p>
          <p className="mkt-hero-cta">
            <a className="mkt-button mkt-button-primary" href="/features">
              Explore the stack{' '}
              <span className="mkt-button-arrow" aria-hidden="true">
                →
              </span>
            </a>
            <GitHubStats />
          </p>
        </header>
      </Spotlight>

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

      <section className="mkt-chapter reveal" aria-labelledby="mkt-stage-title">
        <p className="mkt-eyebrow">01 — Live proof</p>
        <h2 id="mkt-stage-title" className="mkt-chapter-title">
          The pool, on stage
        </h2>
        <p className="mkt-chapter-lede">
          This stage is the framework’s own scene package, stepped live by the pool it describes —{' '}
          {tier.cubes.toLocaleString()} cubes × {tier.steps} steps per beat. Scroll to morph the
          field; click the stage to push it.
        </p>
      </section>

      <ShowcaseScene
        cubeCount={tier.cubes}
        onFormationChange={(name) => setFormation(name)}
        overlay={
          <div className="landing-caption" key={formation}>
            <h2>{story.title}</h2>
            <p>{story.body}</p>
          </div>
        }
      />

      <section className="mkt-chapter reveal" aria-labelledby="mkt-stack-title">
        <p className="mkt-eyebrow">02 — Full stack</p>
        <h2 id="mkt-stack-title" className="mkt-chapter-title">
          Everything a web app needs, in the box
        </h2>
        <p className="mkt-chapter-lede">
          The capability matrix, in short — the Features page renders it in full, each entry traced
          to the shipped package and its proving suite.
        </p>
      </section>

      <div className="reveal">
        <Bento
          ariaLabel="Framework features"
          className="landing-bento"
          items={bentoItems.map((item, index) => ({
            title: item.title,
            description: item.body,
            span: bentoSpans[index % bentoSpans.length],
          }))}
        />
      </div>
      <p className="mkt-more reveal">
        <a href="/features">The full capability matrix →</a>
      </p>

      <section className="mkt-chapter reveal" aria-labelledby="mkt-numbers-title">
        <p className="mkt-eyebrow">03 — Benchmarks</p>
        <h2 id="mkt-numbers-title" className="mkt-chapter-title">
          Pooled compute, measured
        </h2>
        <div className="mkt-stats">
          <div className="mkt-stat">
            <p className="mkt-stat-value">{ENGINE_BENCH.particles.toLocaleString()}</p>
            <p className="mkt-stat-label">
              particles × {ENGINE_BENCH.steps} steps, one physics.integrate call (ENGINE-BENCH
              design point)
            </p>
          </div>
          <div className="mkt-stat">
            <p className="mkt-stat-value">{ENGINE_BENCH.native4Ms} ms</p>
            <p className="mkt-stat-label">
              native pool, 4 threads — against {ENGINE_BENCH.fallbackMs} ms on the main-thread
              fallback
            </p>
          </div>
          <div className="mkt-stat">
            <p className="mkt-stat-value">{ENGINE_BENCH.wasmKernelMs} ms</p>
            <p className="mkt-stat-label">
              the WASM kernel layer — the browser pool’s compute, same workload
            </p>
          </div>
        </div>
        <p className="mkt-more">
          <a href="/showcase">How these numbers were measured →</a>
        </p>
      </section>

      <section className="mkt-chapter reveal" aria-labelledby="mkt-notify-title">
        <p className="mkt-eyebrow">04 — Launch list</p>
        <h2 id="mkt-notify-title" className="mkt-chapter-title">
          One email when v1.0 ships
        </h2>
        <p className="mkt-chapter-lede">
          The form is part of the demo: it validates through @swcstudio/validation and records
          through this app’s own serverless endpoint.
        </p>
        <NotifyForm />
      </section>

      <section className="mkt-final reveal" aria-labelledby="mkt-final-title">
        <p className="mkt-eyebrow">05 — Scaffold</p>
        <h2 id="mkt-final-title" className="mkt-final-title">
          Scaffold it and see
        </h2>
        <p className="landing-install">
          <code className="mono">{CREATE_COMMAND}</code>
        </p>
        <p className="mkt-hero-cta">
          <a
            className="mkt-button mkt-button-primary"
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noreferrer"
          >
            Katalyst on GitHub{' '}
            <span className="mkt-button-arrow" aria-hidden="true">
              →
            </span>
          </a>
          <a className="mkt-button mkt-button-ghost" href="/docs">
            Read the docs
          </a>
        </p>
      </section>
    </div>
  )
}
