/**
 * GitHub repository stats, fail-open (SPE-47637): the chip shows
 * live star/fork counts when the GitHub API answers, and degrades
 * to a plain repository link when it does not — no spinner, no
 * layout shift, no broken section. The static fallback is the
 * link itself, so there is no stale number to date-stamp.
 */

import { useEffect, useState } from 'react'
import { GITHUB_API_REPO_URL, GITHUB_REPO_URL } from '../lib/site'

interface RepoStats {
  stars: number
  forks: number
}

export default function GitHubStats() {
  const [stats, setStats] = useState<RepoStats | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(GITHUB_API_REPO_URL, { headers: { accept: 'application/vnd.github+json' } })
      .then(async (response) => {
        if (!response.ok) {
          return null
        }
        const body = (await response.json()) as {
          stargazers_count?: number
          forks_count?: number
        }
        if (typeof body.stargazers_count !== 'number' || typeof body.forks_count !== 'number') {
          return null
        }
        return { stars: body.stargazers_count, forks: body.forks_count }
      })
      .then((next) => {
        if (!cancelled && next) {
          setStats(next)
        }
      })
      .catch(() => {
        // Fail open: the plain link below is the fallback.
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <a className="mkt-gh-chip" href={GITHUB_REPO_URL} target="_blank" rel="noreferrer">
      <span className="mkt-gh-chip-name">swcstudiospace/katalyst</span>
      {stats ? (
        <span className="mkt-gh-chip-stats">
          ★ {stats.stars} · Forks {stats.forks}
        </span>
      ) : (
        <span className="mkt-gh-chip-stats">Star on GitHub</span>
      )}
    </a>
  )
}
