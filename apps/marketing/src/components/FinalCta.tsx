/**
 * The shared final-CTA pattern (SPE-51274): the largest type on the
 * page (audit G8), the create command, and the two closing actions.
 * Used by the Features index and every feature-area page; Home
 * keeps its own instance of the same pattern.
 */

import { CREATE_COMMAND, GITHUB_REPO_URL } from '../lib/site'

export default function FinalCta() {
  return (
    <section className="mkt-final" aria-labelledby="mkt-final-title">
      <p className="mkt-eyebrow">Scaffold</p>
      <h2 id="mkt-final-title" className="mkt-final-title" data-words-rise>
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
          Read the docs{' '}
          <span className="mkt-button-arrow" aria-hidden="true">
            →
          </span>
        </a>
      </p>
    </section>
  )
}
