/**
 * Docs entry points (SPE-47637). The documentation set as it
 * stands: eleven Rspress pages whose source lives in
 * `apps/docs/docs` in the repo. The links below point at that
 * source — the docs’ current home — rather than at a hosted site
 * this programme has not stood up: the GitBook migration
 * (self-hosted, v0.4 Phase 5) is what moves them, and this page
 * will point at it when it lands. Every code block in those pages
 * is typechecked against the built packages by `docs:check` in
 * CI, so the examples compile against the APIs they document.
 */

import { useReveal } from '../lib/reveal'
import { useSeo } from '../lib/seo'
import { CREATE_COMMAND, DOCS_SOURCE_BASE_URL } from '../lib/site'

interface DocEntry {
  file: string
  title: string
  description: string
}

const DOC_ENTRIES: ReadonlyArray<DocEntry> = [
  {
    file: 'getting-started.md',
    title: 'Getting Started',
    description: 'Install the workspace packages and run your first kernel.',
  },
  {
    file: 'multithreading.md',
    title: 'Multithreading',
    description:
      'One pool interface over native, worker, and fallback backends with benchmark-driven auto routing.',
  },
  {
    file: 'pools.md',
    title: 'Pools',
    description:
      'Named pools with definePool, getPool, and closePool, plus PoolsProvider and useNamedPool for React subtrees.',
  },
  {
    file: 'api.md',
    title: 'Kernel Reference',
    description:
      'Every built-in kernel, its typed parameter shape, return type, and error behaviour — mirrored from the Rust registry.',
  },
  {
    file: 'hooks.md',
    title: 'Hooks',
    description: 'Run kernels from React with useKatalyst and useKatalystQuery.',
  },
  {
    file: 'full-stack.md',
    title: 'Full-Stack Capabilities',
    description:
      'The v0.4 Phase 2 capabilities — auth, database, storage, email, jobs, cache, i18n, deploy targets — as framework code, composed in the reference app.',
  },
  {
    file: 'showcase.md',
    title: 'Showcase Engine',
    description:
      'The default-page 3D engine — geometry on Katalyst tokens, driven by Anime.js and the multithreading pool.',
  },
  {
    file: 'hosting.md',
    title: 'Hosting',
    description:
      'Where each backend runs — static docs, browser WASM workers, and native server runtimes.',
  },
  {
    file: 'ecosystem.md',
    title: 'Ecosystem',
    description: 'The workspace packages around the multithreading core.',
  },
  {
    file: 'react-19.md',
    title: 'React 19 Migration',
    description:
      'What changed when the framework moved from React 18.2 to React 19.3, and what did not.',
  },
]

export default function DocsPage() {
  useReveal()
  useSeo({
    title: 'Docs — Katalyst',
    description:
      'Entry points into the Katalyst documentation: getting started, multithreading, pools, the kernel reference, hooks, the full-stack capabilities and hosting.',
    siteName: 'Katalyst',
  })

  return (
    <div className="landing mkt-page">
      <header className="mkt-page-hero landing-enter">
        <p className="mkt-eyebrow">Documentation</p>
        <h1 className="landing-title">Docs, as they stand</h1>
        <p className="landing-tagline">
          The documentation set lives in the repo at <code className="mono">apps/docs/docs</code>{' '}
          (Rspress today). A self-hosted GitBook migration is Phase 5 of this milestone; until it
          lands, these links go to the source of truth. Every verifiable code block in these pages
          is typechecked against the built packages in CI — an example that stops compiling is a
          failing build, not a stale page.
        </p>
        <p className="landing-install">
          <code className="mono">{CREATE_COMMAND}</code>
        </p>
      </header>

      <div className="landing-grid reveal">
        {DOC_ENTRIES.map((entry) => (
          <article key={entry.file} className="landing-card">
            <h2>
              <a
                className="mkt-card-link"
                href={`${DOCS_SOURCE_BASE_URL}/${entry.file}`}
                target="_blank"
                rel="noreferrer"
              >
                {entry.title}
              </a>
            </h2>
            <p>{entry.description}</p>
          </article>
        ))}
      </div>
    </div>
  )
}
