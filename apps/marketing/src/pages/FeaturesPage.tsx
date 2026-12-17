/**
 * Features index (SPE-51274, audit G2): /features is now an index
 * of the six per-area pages — hairline link rows (index + area
 * name + right-aligned proof meta, padding-shift hover) instead
 * of the old card grid. The full capability matrix still renders
 * on this page below the index: every one of the 22 capability
 * names and surfaces from `../data/capabilities.ts` (the
 * claims-guarded single source, unchanged), so nothing the old
 * page claimed is lost by the move to per-area pages.
 */

import FinalCta from '../components/FinalCta'
import { FEATURE_AREAS } from '../data/areas'
import { CAPABILITY_GROUPS } from '../data/capabilities'
import { useAnimeMotion } from '../lib/motion'
import { useSeo } from '../lib/seo'

export default function FeaturesPage() {
  useAnimeMotion()
  useSeo({
    title: 'Features — Katalyst',
    description:
      'The Katalyst capability matrix by area: multithreading, full-stack adapters, the TanStack data and interface layer, scene and motion, server and deployment, validation and developer experience.',
    siteName: 'Katalyst',
  })

  return (
    <div className="landing mkt-page">
      <header className="mkt-page-hero landing-enter">
        <p className="mkt-eyebrow">01 — Features</p>
        <h1 className="landing-title" data-words-rise>
          Everything a web app needs, in the box
        </h1>
        <p className="landing-tagline">
          Six areas, one per page — each renders its slice of the framework’s committed
          capability inventory in visitor language, with the shipped package and the suite
          that proves it. If a capability is not in the inventory, it is not claimed here.
        </p>
      </header>

      <section className="mkt-chapter" aria-label="Feature areas" data-anime-reveal>
        <p className="mkt-eyebrow">02 — Areas</p>
        <h2 className="mkt-chapter-title" data-words-rise>
          The areas
        </h2>
        <ul className="mkt-rows mkt-index-rows">
          {FEATURE_AREAS.map((area, index) => (
            <li key={area.slug}>
              <a href={`/features/${area.slug}`} className="mkt-index-row">
                <span className="mkt-index-num mono">{String(index + 1).padStart(2, '0')}</span>
                <span className="mkt-index-name">
                  {area.title}
                  <span className="mkt-index-summary">{area.summary}</span>
                </span>
                <span className="mkt-index-meta mono">
                  {area.capabilityNames.length}{' '}
                  {area.capabilityNames.length === 1 ? 'capability' : 'capabilities'} →
                </span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section
        className="mkt-chapter mkt-chapter-band"
        aria-label="Full capability matrix"
        data-anime-reveal
      >
        <p className="mkt-eyebrow">03 — Capability matrix</p>
        <h2 className="mkt-chapter-title" data-words-rise>
          The full matrix, on one page
        </h2>
        {CAPABILITY_GROUPS.map((group) => (
          <div key={group.title} className="mkt-matrix-group">
            <h3 className="mkt-group-title">{group.title}</h3>
            <p className="mkt-group-intro">{group.intro}</p>
            <ul className="mkt-rows">
              {group.capabilities.map((capability) => (
                <li key={capability.name} className="mkt-row mkt-row-compact">
                  <span className="mkt-row-name-inline">{capability.name}</span>
                  <span className="mkt-row-surface mono">{capability.surface}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="mkt-more">
          The source of truth is <code className="mono">docs/FULL-STACK-INVENTORY.md</code> in
          the repo — dispositions, spike evidence and the capabilities deliberately not
          adopted are all recorded there.
        </p>
      </section>

      <FinalCta />
    </div>
  )
}
