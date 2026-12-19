/**
 * Site constants for the marketing app (SPE-47637). One source for
 * the URLs every page links to, so the claims sweep and the link
 * checks sweep one file instead of five pages.
 */

export const GITHUB_REPO_URL = 'https://github.com/swcstudiospace/katalyst'
export const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`
export const GITHUB_API_REPO_URL = 'https://api.github.com/repos/swcstudiospace/katalyst'

/**
 * The documentation site (SPE-51275): the GitBook (HonKit) build
 * of `docs/` in this repo (migrated from Rspress in v0.4 Phase 5),
 * deployed as its own Vercel project, katalyst-docs. The book is
 * the canonical docs home — the nav, the footer Docs column and
 * the /docs overview's chapter cards all link out to it.
 */
export const DOCS_SITE_URL = 'https://katalyst-docs.vercel.app'

/** The create command, exactly as create-katalyst documents it. */
export const CREATE_COMMAND = 'npm create @swcstudio/katalyst my-app'
