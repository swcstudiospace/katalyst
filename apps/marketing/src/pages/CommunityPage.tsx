/**
 * Community / GitHub (SPE-47637). The project lives on GitHub;
 * this page is the honest front door: the repository, its issue
 * tracker, and the same launch-list form as the home page. The
 * stats chip fails open — when the GitHub API does not answer,
 * the page shows the plain link and nothing breaks.
 */

import GitHubStats from '../components/GitHubStats'
import NotifyForm from '../components/NotifyForm'
import { useReveal } from '../lib/reveal'
import { useSeo } from '../lib/seo'
import { GITHUB_ISSUES_URL, GITHUB_REPO_URL } from '../lib/site'

export default function CommunityPage() {
  useReveal()
  useSeo({
    title: 'Community — Katalyst',
    description: 'Katalyst on GitHub: the repository, the issue tracker, and the v1.0 launch list.',
    siteName: 'Katalyst',
  })

  return (
    <div className="landing mkt-page">
      <header className="mkt-page-hero landing-enter">
        <p className="mkt-eyebrow">Community</p>
        <h1 className="landing-title">Built in the open</h1>
        <p className="landing-tagline">
          Katalyst is developed in public: the framework, its benches, its planning records and this
          website all live in one repository.
        </p>
        <p className="mkt-hero-cta">
          <GitHubStats />
        </p>
      </header>

      <div className="landing-grid reveal">
        <article className="landing-card">
          <h2>The repository</h2>
          <p>
            Source, issues and the programme’s planning records — the .planning tree is the same
            record the phases execute against.
          </p>
          <p className="mkt-card-evidence">
            <a href={GITHUB_REPO_URL} target="_blank" rel="noreferrer">
              github.com/swcstudiospace/katalyst
            </a>
          </p>
        </article>
        <article className="landing-card">
          <h2>Issues & proposals</h2>
          <p>
            Bugs, capability proposals and benchmark challenges belong on the tracker. A claim about
            the pool is welcome — bring a bench.
          </p>
          <p className="mkt-card-evidence">
            <a href={GITHUB_ISSUES_URL} target="_blank" rel="noreferrer">
              Open an issue
            </a>
          </p>
        </article>
        <article className="landing-card">
          <h2>The studio</h2>
          <p>
            Katalyst is built by Spectrum Web Co, a Sydney studio. The framework’s design patterns —
            including this site’s structure — come from the studio’s production work.
          </p>
          <p className="mkt-card-evidence">
            <a href="https://www.spectrumweb.co" target="_blank" rel="noreferrer">
              spectrumweb.co
            </a>
          </p>
        </article>
      </div>

      <section className="mkt-chapter reveal" aria-labelledby="community-notify-title">
        <p className="mkt-eyebrow">Launch list</p>
        <h2 id="community-notify-title" className="mkt-chapter-title">
          One email when v1.0 ships
        </h2>
        <NotifyForm />
      </section>
    </div>
  )
}
