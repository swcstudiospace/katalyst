/**
 * Feature-area grouping for the redesigned Features pages
 * (SPE-51274, audit §6). The capability entries themselves stay in
 * `./capabilities.ts` — the claims-guarded single source, unchanged.
 * This module only decides which named capabilities belong to which
 * area page, and carries the area-level visitor copy. Every name
 * listed here must exist in capabilities.ts; the six areas partition
 * the 22 capabilities exactly once.
 */

export interface FeatureArea {
  /** Route slug: /features/<slug>. */
  slug: string
  /** Area name as rendered in headings and the index. */
  title: string
  /** One-line summary for the index row and page lede. */
  summary: string
  /** The "what it is" chapter copy. */
  intro: string
  /** Capability names (from capabilities.ts) shown on this page, in order. */
  capabilityNames: ReadonlyArray<string>
}

export const FEATURE_AREAS: ReadonlyArray<FeatureArea> = [
  {
    slug: 'multithreading',
    title: 'Multithreading Pools',
    summary: 'Typed Rust kernels behind one TypeScript Pool contract, on three backends.',
    intro:
      'Katalyst puts real parallel compute in the box: kernels written in Rust run behind a single TypeScript Pool contract, and the same call routes to the native backend, a Web Worker + WASM backend, or a main-thread fallback — with bitwise-identical results, held by the cross-backend parity suite. Named pools let an app route each workload by measured evidence instead of by guesswork.',
    capabilityNames: ['Multithreaded compute'],
  },
  {
    slug: 'full-stack',
    title: 'Full-Stack Adapters',
    summary: 'Auth, database, storage, email, jobs, cache and i18n as framework packages.',
    intro:
      'The full-stack capabilities ship as framework code, not recipes: each one is a small core interface, an embedded or test adapter that runs in CI with no external service, and a contract suite every adapter must pass. The reference app composes them all — sign-in, note CRUD through the cache, a job-rendered email in the capture outbox, uploads and locales — so the composed behaviour is proven, not just the parts.',
    capabilityNames: [
      'Auth & sessions',
      'Database & migrations',
      'File storage',
      'Transactional email',
      'Background jobs',
      'Caching',
      'Internationalisation',
      'Reference app',
    ],
  },
  {
    slug: 'data-interface',
    title: 'Data & Interface',
    summary:
      'The TanStack layer: Query, Router, Table, Virtual and Form, wired through @swcstudio/react.',
    intro:
      'For data and interface Katalyst adopts the TanStack suite as-is and wires it through @swcstudio/react: query cache keys tie to pool payloads, routing is type-safe and code-based, tables and lists virtualise, and form state validates through the shared validator. This site is itself an EMP app running those routes.',
    capabilityNames: ['Data fetching', 'Routing', 'Tables & virtualised lists', 'Forms'],
  },
  {
    slug: 'scene-motion',
    title: 'Scene & Motion',
    summary: 'One motion engine — Anime.js — and the @swcstudio/scene stage it animates.',
    intro:
      'Motion in Katalyst runs on a single engine, Anime.js, with a curated component set ported to it; a CI guard keeps any second engine out. The scene package builds on it: a WebGL cube field stepped live by the multithreading pool, with formation morphs, a telemetry HUD and a degradation ladder that falls back honestly when WebGL or workers are unavailable.',
    capabilityNames: ['Motion'],
  },
  {
    slug: 'server-deploy',
    title: 'Server & Deploy',
    summary: 'A proven server template, and deployment targets generated from one source.',
    intro:
      'The server template productises TanStack Start on Rsbuild — SSR, streaming, a schema-validated server function, an API route and middleware composition — and is proven over real HTTP under both Node and Deno. Deployment targets are generated from one source with build-output contracts, so the Node, Deno, Vercel and static shapes cannot drift apart.',
    capabilityNames: ['Server template', 'Deployment targets'],
  },
  {
    slug: 'validation-dx',
    title: 'Validation & DX',
    summary:
      'One schema surface for validation, env and SEO — plus observability, scaffolding and AI.',
    intro:
      'A single Standard Schema surface validates on client, server and Deno; the same validation package types environment configuration, returning errors that carry issue paths and messages only — never values. Around it sit the developer-experience pieces: SEO descriptors rendered identically on client and server, structured observability with deep secret redaction, a scaffolder that generates a workspace app from the dogfooded template, and the AI wrapper package apps consume.',
    capabilityNames: [
      'Validation',
      'SEO & meta',
      'Env configuration',
      'Observability',
      'Scaffolding',
      'AI features',
    ],
  },
]

export function areaBySlug(slug: string): FeatureArea | undefined {
  return FEATURE_AREAS.find((area) => area.slug === slug)
}
