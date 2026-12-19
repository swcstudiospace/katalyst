/**
 * Docs overview (SPE-47637; GitBook association SPE-51275). The
 * documentation set — eleven GitBook pages whose source lives in
 * `docs/` in the repo — is published as its own site,
 * katalyst-docs (the HonKit build of `docs/`, on Vercel). This
 * page is the overview: the book's chapters as numbered cards,
 * each opening the chapter on the docs site. Every code block in
 * those pages is typechecked against the built packages by
 * `docs:check` in CI, so the examples compile against the APIs
 * they document.
 */

import { useReveal } from '../lib/reveal'
import { useSeo } from '../lib/seo'
import { CREATE_COMMAND, DOCS_SITE_URL } from '../lib/site'

interface DocEntry {
  path: string
  title: string
  description: string
}

const DOC_ENTRIES: ReadonlyArray<DocEntry> = [
  {
    path: '',
    title: 'Katalyst',
    description:
      'The framework in one page — what Katalyst is, and how the pool, the kernels and the packages fit together.',
  },
  {
    path: 'getting-started.html',
    title: 'Getting Started',
    description: 'Install the workspace packages and run your first kernel.',
  },
  {
    path: 'hooks.html',
    title: 'Hooks',
    description: 'Run kernels from React with useKatalyst and useKatalystQuery.',
  },
  {
    path: 'multithreading.html',
    title: 'Multithreading',
    description:
      'One pool interface over native, worker, and fallback backends with benchmark-driven auto routing.',
  },
  {
    path: 'pools.html',
    title: 'Pools',
    description:
      'Named pools with definePool, getPool, and closePool, plus PoolsProvider and useNamedPool for React subtrees.',
  },
  {
    path: 'showcase.html',
    title: 'Showcase Engine',
    description:
      'The default-page 3D engine — geometry on Katalyst tokens, driven by Anime.js and the multithreading pool.',
  },
  {
    path: 'ecosystem.html',
    title: 'Ecosystem',
    description: 'The workspace packages around the multithreading core.',
  },
  {
    path: 'hosting.html',
    title: 'Hosting',
    description:
      'Where each backend runs — static docs, browser WASM workers, and native server runtimes.',
  },
  {
    path: 'react-19.html',
    title: 'React 19 Migration',
    description:
      'What changed when the framework moved from React 18.2 to React 19.3, and what did not.',
  },
  {
    path: 'full-stack.html',
    title: 'Full-Stack Capabilities',
    description:
      'The v0.4 Phase 2 capabilities — auth, database, storage, email, jobs, cache, i18n, deploy targets — as framework code, composed in the reference app.',
  },
  {
    path: 'api.html',
    title: 'Kernel Reference',
    description:
      'Every built-in kernel, its typed parameter shape, return type, and error behaviour — mirrored from the Rust registry.',
  },
]

export default function DocsPage() {
  useReveal()
  useSeo({
    title: 'Docs — Katalyst',
    description:
      'The Katalyst documentation on its own site, chapter by chapter: getting started, hooks, multithreading, pools, the kernel reference, the full-stack capabilities and hosting.',
    siteName: 'Katalyst',
  })

  return (
    <div className="landing mkt-page">
      <header className="mkt-page-hero landing-enter">
        <p className="mkt-eyebrow">Documentation</p>
        <h1 className="landing-title">Docs, as they stand</h1>
        <p className="landing-tagline">
          The documentation set lives in the repo at <code className="mono">docs/</code> in GitBook
          form and is published as its own site — each chapter below opens on the docs site. Every
          verifiable code block in those pages is typechecked against the built packages in CI — an
          example that stops compiling is a failing build, not a stale page.
        </p>
        <p className="landing-install">
          <code className="mono">{CREATE_COMMAND}</code>
        </p>
      </header>

      <div className="landing-grid reveal">
        {DOC_ENTRIES.map((entry, index) => (
          <article key={entry.title} className="landing-card">
            <p className="mkt-index-num mono">{String(index + 1).padStart(2, '0')}</p>
            <h2>
              <a
                className="mkt-card-link"
                href={entry.path ? `${DOCS_SITE_URL}/${entry.path}` : DOCS_SITE_URL}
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
