/**
 * The capability matrix in visitor language (SPE-47637), rendered
 * by the Features page. Every entry traces to
 * `docs/FULL-STACK-INVENTORY.md` — the disposition, the shipped
 * package (or app), and the proving evidence named there. The
 * claims sweep (SPE-47638) checks this module against the
 * inventory; `tests/capabilities.test.ts` asserts every named
 * package/app actually exists in the workspace, so an entry for
 * something unshipped fails CI rather than reaching a visitor.
 */

/** A machine-checkable version claim: a manifest + the pin it must carry. */
export interface VersionPin {
  /** Workspace-relative path of the package.json to read. */
  manifest: string
  /** The dependency whose pin is claimed. */
  dependency: string
  /** The exact pinned version claimed on the page. */
  version: string
}

export interface Capability {
  /** Visitor-facing name. */
  name: string
  /** The shipped surface: an `@swcstudio/*` package or an app path. */
  surface: string
  /** Where the surface lives, for the existence check. */
  surfacePath: string
  /** One visitor-language sentence — no unbacked adjectives. */
  blurb: string
  /** The proof, as named in FULL-STACK-INVENTORY. */
  evidence: string
  /** Every version number named for this entry, checkable in CI. */
  versionPins?: ReadonlyArray<VersionPin>
}

export interface CapabilityGroup {
  title: string
  intro: string
  capabilities: ReadonlyArray<Capability>
}

export const CAPABILITY_GROUPS: ReadonlyArray<CapabilityGroup> = [
  {
    title: 'The foundation',
    intro: 'Shipped before v0.4 and exercised by every app in this repo — including this site.',
    capabilities: [
      {
        name: 'Multithreaded compute',
        surface: '@swcstudio/multithreading',
        surfacePath: 'packages/multithreading',
        blurb:
          'Typed Rust kernels behind one TypeScript Pool contract, on three backends: native (napi), Web Worker + WASM, and a main-thread fallback — with named pools via definePool / getPool.',
        evidence:
          'Contract + bitwise-parity suites and the browser proof; ENGINE-BENCH measurements.',
      },
      {
        name: 'Data fetching',
        surface: 'TanStack Query 5.108.6',
        surfacePath: 'packages/react',
        blurb:
          'Async state via TanStack Query, wired through @swcstudio/react — useKatalystQuery ties query cache keys to pool payloads.',
        evidence: 'Adopted ecosystem package; exercised by the example app suite.',
        versionPins: [
          {
            manifest: 'apps/marketing/package.json',
            dependency: '@tanstack/react-query',
            version: '5.108.6',
          },
        ],
      },
      {
        name: 'Routing',
        surface: 'TanStack Router 1.171.0',
        surfacePath: 'apps/example',
        blurb:
          'Type-safe client routing — this site’s five routes are TanStack Router routes in an EMP app.',
        evidence: 'Adopted ecosystem package; runs in apps/example and this app.',
        versionPins: [
          {
            manifest: 'apps/marketing/package.json',
            dependency: '@tanstack/react-router',
            version: '1.171.0',
          },
        ],
      },
      {
        name: 'Tables & virtualised lists',
        surface: 'TanStack Table 9.3.1 · Virtual 3.14.32',
        surfacePath: 'apps/example',
        blurb: 'Sortable tables and windowed lists from the TanStack suite, adopted as-is.',
        evidence: 'Adopted ecosystem packages; example app suites cover both.',
        versionPins: [
          {
            manifest: 'apps/example/package.json',
            dependency: '@tanstack/react-table',
            version: '9.3.1',
          },
          {
            manifest: 'apps/example/package.json',
            dependency: '@tanstack/react-virtual',
            version: '3.14.32',
          },
        ],
      },
      {
        name: 'Forms',
        surface: 'TanStack Form 1.33.6',
        surfacePath: 'apps/example',
        blurb: 'Form state from TanStack Form, validated through the shared validator below.',
        evidence: 'Adopted ecosystem package; example app form suite.',
        versionPins: [
          {
            manifest: 'apps/example/package.json',
            dependency: '@tanstack/react-form',
            version: '1.33.6',
          },
        ],
      },
      {
        name: 'Motion',
        surface: 'Anime.js 4.5.0',
        surfacePath: 'packages/ui',
        blurb:
          'One motion engine — Anime.js — with a curated component set ported to it. framer-motion is excluded by a CI guard.',
        evidence: 'CI motion-engine guard; @swcstudio/ui port suites.',
        versionPins: [
          { manifest: 'apps/marketing/package.json', dependency: 'animejs', version: '4.5.0' },
        ],
      },
      {
        name: 'Scaffolding',
        surface: '@swcstudio/create-katalyst',
        surfacePath: 'packages/create-katalyst',
        blurb:
          'npm create @swcstudio/katalyst scaffolds a workspace app from the dogfooded example template.',
        evidence: 'The scaffold-proof CI job builds a generated app end to end.',
      },
      {
        name: 'AI features',
        surface: '@swcstudio/ai',
        surfacePath: 'packages/ai',
        blurb: 'The Vercel AI SDK behind an org wrapper package, so apps consume one surface.',
        evidence: 'Shipped wrapper package (inventory: ALREADY_COVERED).',
      },
    ],
  },
  {
    title: 'Adopted & built thin for v0.4',
    intro: 'Decided by spike evidence in Phase 1, each with its proving suite named.',
    capabilities: [
      {
        name: 'Validation',
        surface: '@swcstudio/validation',
        surfacePath: 'packages/validation',
        blurb:
          'One Standard Schema surface for client, server and Deno. The implementation is Valibot 1.6.0 — chosen on a four-criteria spike where the bundle was decisive: 1,560 B gzip against Zod’s 23,471 B.',
        evidence:
          'Cross-runtime contract tests (rstest + a Deno leg over one canonical case file).',
        versionPins: [
          { manifest: 'packages/validation/package.json', dependency: 'valibot', version: '1.6.0' },
        ],
      },
      {
        name: 'Server template',
        surface: 'apps/start-rsbuild',
        surfacePath: 'apps/start-rsbuild',
        blurb:
          'SSR, streaming, a schema-validated server function, an API route and middleware composition — TanStack Start 1.170.1 on Rsbuild, productised as the server template.',
        evidence: 'Proven over real HTTP under Node and Deno (SERVER-TEMPLATE-PROOF).',
        versionPins: [
          {
            manifest: 'apps/start-rsbuild/package.json',
            dependency: '@tanstack/react-start',
            version: '1.170.1',
          },
        ],
      },
      {
        name: 'SEO & meta',
        surface: '@swcstudio/seo',
        surfacePath: 'packages/seo',
        blurb:
          'One descriptor source renders both the client head and the SSR string — this site’s page heads are built with it.',
        evidence:
          'A parity test round-trips the SSR string through a DOM and demands identical tags.',
      },
      {
        name: 'Env configuration',
        surface: '@swcstudio/validation/env',
        surfacePath: 'packages/validation',
        blurb:
          'defineEnv returns frozen typed config or an error carrying issue paths and messages only — never values.',
        evidence: 'A planted-secret test proves values never appear in errors.',
      },
      {
        name: 'Observability',
        surface: '@swcstudio/observability',
        surfacePath: 'packages/observability',
        blurb:
          'Structured logging and an error-reporting hook, zero-config no-op-safe, with deep redaction of secret-pattern keys.',
        evidence: 'Planted-secret tests, including a throwing sink and circular context.',
      },
    ],
  },
  {
    title: 'Full-stack packages',
    intro:
      'Phase 2 shipped each capability as framework code: a small core interface, an embedded/test adapter that runs in CI with no external service, and a contract suite every adapter must pass.',
    capabilities: [
      {
        name: 'Auth & sessions',
        surface: '@swcstudio/auth',
        surfacePath: 'packages/auth',
        blurb:
          'AuthService over credential/session store interfaces: scrypt password hashes, opaque tokens hashed at rest.',
        evidence: '11 contract tests; template sign-in proven over HTTP under Node and Deno.',
      },
      {
        name: 'Database & migrations',
        surface: '@swcstudio/db',
        surfacePath: 'packages/db',
        blurb:
          'A typed layer over SQLite via node:sqlite — zero new dependencies, flag-free on Node 24 and Deno — with a checksummed migration runner.',
        evidence: '12 contract tests plus a Deno leg.',
      },
      {
        name: 'File storage',
        surface: '@swcstudio/storage',
        surfacePath: 'packages/storage',
        blurb:
          'One storage adapter interface with in-memory and sandboxed-disk adapters, and HMAC capability URLs.',
        evidence: '18 contract tests, including the path-traversal set.',
      },
      {
        name: 'Transactional email',
        surface: '@swcstudio/email',
        surfacePath: 'packages/email',
        blurb:
          'A validated Mailer with schema-checked templates, a capture transport for tests, and a real SMTP client transport.',
        evidence:
          '8 tests; the SMTP transport is proven against an in-process SMTP double over a real socket.',
      },
      {
        name: 'Background jobs',
        surface: '@swcstudio/jobs',
        surfacePath: 'packages/jobs',
        blurb:
          'An in-process queue with delays, exponential backoff and a dead-letter path, plus a 5-field cron parser and scheduler.',
        evidence: '17 tests on an injectable clock.',
      },
      {
        name: 'Caching',
        surface: '@swcstudio/cache',
        surfacePath: 'packages/cache',
        blurb:
          'A KV surface with stated LRU eviction, lazy clock-driven TTL, tag invalidation and getOrSet read-through.',
        evidence: '7 contract tests.',
      },
      {
        name: 'Internationalisation',
        surface: '@swcstudio/i18n',
        surfacePath: 'packages/i18n',
        blurb:
          'Typed message catalogues with exact → language-only → fallback negotiation and Intl number/date/plural formatting.',
        evidence: '9 tests; React binding at @swcstudio/i18n/react.',
      },
      {
        name: 'Deployment targets',
        surface: '@swcstudio/deploy',
        surfacePath: 'packages/deploy',
        blurb:
          'Node, Deno, Vercel and static target specs generated from one source, with build-output contracts — this site deploys through the Vercel target’s pattern.',
        evidence:
          '7 tests; the template’s committed vercel.json is asserted byte-equal to generator output.',
      },
      {
        name: 'Reference app',
        surface: 'apps/reference',
        surfacePath: 'apps/reference',
        blurb:
          'All seven Phase 2 capabilities composed in one app: sign-in, note CRUD through the cache, a job-rendered email in the capture outbox, uploads, locales.',
        evidence:
          'Boot-proven over real HTTP in CI; recipes in the docs document only this shipped code.',
      },
    ],
  },
]
