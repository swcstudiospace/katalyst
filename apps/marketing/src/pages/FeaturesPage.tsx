/**
 * Features (SPE-47637): the committed capability matrix rendered
 * in visitor language. The content is data — `../data/capabilities.ts`,
 * traced entry-by-entry to `docs/FULL-STACK-INVENTORY.md` by the
 * claims sweep (SPE-47638) and guarded by
 * `tests/capabilities.test.ts`, which fails if a named package or
 * app does not exist in the workspace.
 */

import { CAPABILITY_GROUPS } from '../data/capabilities'
import { useReveal } from '../lib/reveal'
import { useSeo } from '../lib/seo'

export default function FeaturesPage() {
  useReveal()
  useSeo({
    title: 'Features — Katalyst',
    description:
      'The Katalyst capability matrix: multithreading, routing, forms, validation, a proven server template, and auth, database, storage, email, jobs, cache, i18n and deployment targets shipped as framework packages.',
    siteName: 'Katalyst',
  })

  return (
    <div className="landing mkt-page">
      <header className="mkt-page-hero landing-enter">
        <p className="mkt-eyebrow">Features</p>
        <h1 className="landing-title">Everything a web app needs, in the box</h1>
        <p className="landing-tagline">
          This page renders the framework’s committed capability inventory in visitor language.
          Every entry names the shipped package and the suite that proves it — if a capability is
          not in the inventory, it is not claimed here.
        </p>
      </header>

      {CAPABILITY_GROUPS.map((group) => (
        <section key={group.title} className="reveal" aria-label={group.title}>
          <h2 className="mkt-group-title">{group.title}</h2>
          <p className="mkt-group-intro">{group.intro}</p>
          <div className="landing-grid">
            {group.capabilities.map((capability) => (
              <article key={capability.name} className="landing-card">
                <h3>{capability.name}</h3>
                <p className="mkt-card-surface mono">{capability.surface}</p>
                <p>{capability.blurb}</p>
                <p className="mkt-card-evidence">Proof: {capability.evidence}</p>
              </article>
            ))}
          </div>
        </section>
      ))}

      <p className="mkt-more reveal">
        The source of truth is <code className="mono">docs/FULL-STACK-INVENTORY.md</code> in the
        repo — dispositions, spike evidence and the capabilities deliberately not adopted are all
        recorded there.
      </p>
    </div>
  )
}
