/**
 * Site constants for the marketing app (SPE-47637). One source for
 * the URLs every page links to, so the claims sweep and the link
 * checks sweep one file instead of five pages.
 */

export const GITHUB_REPO_URL = 'https://github.com/swcstudiospace/katalyst'
export const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`
export const GITHUB_API_REPO_URL = 'https://api.github.com/repos/swcstudiospace/katalyst'

/**
 * Docs as they stand: the GitBook content tree in this repo
 * (migrated from Rspress in v0.4 Phase 5). The set is served by a
 * self-hosted GitBook (HonKit) service on the project VPS; the
 * links below point at the source of truth on GitHub, which is
 * the same tree the service renders.
 */
export const DOCS_SOURCE_BASE_URL = `${GITHUB_REPO_URL}/blob/main/docs`

/** The create command, exactly as create-katalyst documents it. */
export const CREATE_COMMAND = 'npm create @swcstudio/katalyst my-app'
