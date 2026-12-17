/**
 * Per-area feature pages (SPE-51274, audit §6): one parametrised
 * page for the six feature areas in `../data/areas.ts`, routed at
 * /features/<slug> from router.tsx. Anatomy follows the spectrum
 * archetypes in Katalyst's palette: numbered-eyebrow hero → what
 * it is → capability hairline rows with proof badges (G9) →
 * worked example (§6.1, verbatim from the docs) → live proof
 * where one exists → next-area link row → shared final CTA.
 * Chapters alternate plain and charcoal-band surfaces (G7).
 */

import { Link } from '@tanstack/react-router'
import FinalCta from '../components/FinalCta'
import { FEATURE_AREAS, areaBySlug } from '../data/areas'
import { CAPABILITY_GROUPS, type Capability } from '../data/capabilities'
import { exampleForArea } from '../data/examples'
import { CUBE_FIELD, ENGINE_BENCH, PARITY_CONTRACT_TESTS } from '../data/numbers'
import { useAnimeMotion } from '../lib/motion'
import { useSeo } from '../lib/seo'

const ALL_CAPABILITIES: ReadonlyArray<Capability> = CAPABILITY_GROUPS.flatMap(
  (group) => group.capabilities,
)

function capabilityByName(name: string): Capability {
  const found = ALL_CAPABILITIES.find((capability) => capability.name === name)
  if (!found) {
    throw new Error(`areas.ts names a capability that capabilities.ts does not carry: ${name}`)
  }
  return found
}

/** Test counts and bench figures get the live-dot badge variant (G9). */
function isLiveProof(evidence: string): boolean {
  return /\d/.test(evidence) && /(test|bench|measured|proof|suite)/i.test(evidence)
}

function ProofBadge({ evidence }: { evidence: string }) {
  return (
    <span className={isLiveProof(evidence) ? 'mkt-badge mkt-badge-live' : 'mkt-badge'}>
      {isLiveProof(evidence) ? <span className="mkt-badge-dot" aria-hidden="true" /> : null}
      {evidence}
    </span>
  )
}

function LiveProof({ slug }: { slug: string }) {
  if (slug === 'multithreading') {
    return (
      <div className="mkt-stats">
        <div className="mkt-stat">
          <p className="mkt-stat-value">{PARITY_CONTRACT_TESTS}</p>
          <p className="mkt-stat-label">
            cross-backend parity contract tests hold the three backends bitwise-identical
          </p>
        </div>
        <div className="mkt-stat">
          <p className="mkt-stat-value">{ENGINE_BENCH.native4Ms} ms</p>
          <p className="mkt-stat-label">
            native pool, 4 threads, {ENGINE_BENCH.particles.toLocaleString()} particles ×{' '}
            {ENGINE_BENCH.steps} steps — against {ENGINE_BENCH.fallbackMs} ms on the main-thread
            fallback (ENGINE-BENCH)
          </p>
        </div>
        <div className="mkt-stat">
          <p className="mkt-stat-value">{ENGINE_BENCH.wasmKernelMs} ms</p>
          <p className="mkt-stat-label">the WASM kernel layer — the browser pool’s compute</p>
        </div>
      </div>
    )
  }
  if (slug === 'scene-motion') {
    return (
      <div className="mkt-stats">
        <div className="mkt-stat">
          <p className="mkt-stat-value">{CUBE_FIELD.marketingTier.cubes.toLocaleString()}</p>
          <p className="mkt-stat-label">
            cubes on this site’s stage — the cube-field bench’s marketing tier, stepped by the
            pool at ≈{CUBE_FIELD.marketingTier.wasmKernelMs} ms per beat against ≈
            {CUBE_FIELD.marketingTier.fallbackMs} ms on the fallback
          </p>
        </div>
        <div className="mkt-stat">
          <p className="mkt-stat-value">{CUBE_FIELD.supportedMax.toLocaleString()}</p>
          <p className="mkt-stat-label">cubes at the bench’s supported maximum design point</p>
        </div>
        <div className="mkt-stat">
          <p className="mkt-stat-value">{PARITY_CONTRACT_TESTS}</p>
          <p className="mkt-stat-label">
            parity contract tests behind the pool that steps the stage
          </p>
        </div>
      </div>
    )
  }
  return null
}

export default function FeatureAreaPage({ slug }: { slug: string }) {
  const area = areaBySlug(slug)
  useAnimeMotion()
  useSeo({
    title: area ? `${area.title} — Katalyst Features` : 'Features — Katalyst',
    description: area?.summary ?? 'The Katalyst capability matrix, by feature area.',
    siteName: 'Katalyst',
  })
  if (!area) {
    return (
      <div className="landing mkt-page">
        <header className="mkt-page-hero landing-enter">
          <p className="mkt-eyebrow">Features</p>
          <h1 className="landing-title">Unknown feature area</h1>
          <p className="landing-tagline">
            <Link to="/features">Back to the features index</Link>
          </p>
        </header>
      </div>
    )
  }

  const areaIndex = FEATURE_AREAS.findIndex((entry) => entry.slug === area.slug)
  const nextArea = FEATURE_AREAS[areaIndex + 1]
  const capabilities = area.capabilityNames.map(capabilityByName)
  const example = exampleForArea(area.slug)
  const hasLiveProof = area.slug === 'multithreading' || area.slug === 'scene-motion'
  let chapter = 0
  const nextChapter = () => {
    chapter += 1
    return String(chapter).padStart(2, '0')
  }

  return (
    <div className="landing mkt-page">
      <header className="mkt-page-hero landing-enter">
        <p className="mkt-eyebrow">
          {String(areaIndex + 1).padStart(2, '0')} — {area.title}
        </p>
        <h1 className="landing-title" data-words-rise>
          {area.title}
        </h1>
        <p className="landing-tagline">{area.summary}</p>
      </header>

      <section className="mkt-chapter" aria-label="What it is" data-anime-reveal>
        <p className="mkt-eyebrow">{nextChapter()} — What it is</p>
        <h2 className="mkt-chapter-title" data-words-rise>
          What it is
        </h2>
        <p className="mkt-chapter-lede">{area.intro}</p>
      </section>

      <section
        className="mkt-chapter mkt-chapter-band"
        aria-label="Capabilities"
        data-anime-reveal
      >
        <p className="mkt-eyebrow">{nextChapter()} — Capabilities</p>
        <h2 className="mkt-chapter-title" data-words-rise>
          The capabilities
        </h2>
        <ul className="mkt-rows">
          {capabilities.map((capability) => (
            <li key={capability.name} className="mkt-row">
              <div className="mkt-row-main">
                <h3 className="mkt-row-name">{capability.name}</h3>
                <p className="mkt-row-surface mono">{capability.surface}</p>
                <p className="mkt-row-blurb">{capability.blurb}</p>
              </div>
              <ProofBadge evidence={capability.evidence} />
            </li>
          ))}
        </ul>
      </section>

      {example ? (
        <section className="mkt-chapter" aria-label="Worked example" data-anime-reveal>
          <p className="mkt-eyebrow">{nextChapter()} — Worked example</p>
          <h2 className="mkt-chapter-title" data-words-rise>
            Worked example
          </h2>
          <p className="mkt-chapter-lede">
            Copied verbatim from the documentation — the same snippet the docs verification
            suite checks.
          </p>
          <pre className="mkt-code">
            <code>{example.code}</code>
          </pre>
          <p className="mkt-code-source mono">
            Source: {example.sourcePage} · block {example.blockIndex} · verified in
            docs/docs-manifest.json
          </p>
        </section>
      ) : null}

      {hasLiveProof ? (
        <section
          className="mkt-chapter mkt-chapter-band"
          aria-label="Live proof"
          data-anime-reveal
        >
          <p className="mkt-eyebrow">{nextChapter()} — Live proof</p>
          <h2 className="mkt-chapter-title" data-words-rise>
            Measured, not asserted
          </h2>
          <LiveProof slug={area.slug} />
        </section>
      ) : null}

      <nav className="mkt-next" aria-label="Next feature area" data-anime-reveal>
        {nextArea ? (
          <a href={`/features/${nextArea.slug}`} className="mkt-index-row">
            <span className="mkt-index-num mono">
              {String(areaIndex + 2).padStart(2, '0')}
            </span>
            <span className="mkt-index-name">Next: {nextArea.title}</span>
            <span className="mkt-index-meta mono">
              {nextArea.capabilityNames.length}{' '}
              {nextArea.capabilityNames.length === 1 ? 'capability' : 'capabilities'} →
            </span>
          </a>
        ) : (
          <Link to="/features" className="mkt-index-row">
            <span className="mkt-index-num mono">↑</span>
            <span className="mkt-index-name">All feature areas</span>
            <span className="mkt-index-meta mono">{FEATURE_AREAS.length} areas →</span>
          </Link>
        )}
      </nav>

      <FinalCta />
    </div>
  )
}
