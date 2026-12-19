import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import serverEntry from './dist/server/index.js'
// Explicit `.ts`: host.ts runs unbundled under `node --experimental-strip-types`
// (server.ts), which resolves only full file names. tsconfig enables
// `rewriteRelativeImportExtensions`, which accepts `.ts` imports without
// requiring `noEmit` and rewrites them to `.js` if tsc ever emits.
import { applySecurityHeaders } from './src/security-headers.ts'

// Static-asset + SSR fallthrough handler for the Rsbuild-built TanStack
// Start app (SPE-46108 fallback; hardened in v0.3 Phase 4). Built client
// assets under dist/client are served first; everything else falls
// through to the Start handler, which SSRs. Kept separate from server.ts
// so tests can exercise the handler without binding a port.
const clientDir: string = join(import.meta.dirname, 'dist', 'client', 'assets')
const assetsPrefix = '/assets/'
const contentTypes: Record<string, string> = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

/**
 * Resolve an asset pathname to a file inside clientDir, or null when it
 * is not an asset path or escapes the directory. `..`, empty, encoded
 * (`%`) and backslash segments are rejected before any filesystem touch,
 * so neither raw nor percent-encoded traversal can read outside dist.
 */
export function resolveAsset(pathname: string): string | null {
  if (!pathname.startsWith(assetsPrefix)) {
    return null
  }
  const segments: string[] = []
  for (const segment of pathname.slice(assetsPrefix.length).split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..' || segment.includes('\\') || segment.includes('%')) {
      return null
    }
    segments.push(segment)
  }
  if (segments.length === 0) {
    return null
  }
  return join(clientDir, ...segments)
}

// An inline <script> (no src attribute): the code Start's SSR inlines.
const inlineScript = /<script(?![^>]*\ssrc=)[^>]*>/i

/**
 * Security headers for a response that bypassed securityHeadersMiddleware.
 * A response the middleware handled already carries its per-request nonce
 * CSP; re-applying the nonce-less policy would block Start's inline
 * hydration scripts, so it is returned untouched. Anything else (framework-
 * level 404s, errors raised before the chain runs) gets the shared set with
 * the nonce-less CSP, except HTML that holds inline scripts: no nonce can be
 * retrofitted onto already-rendered markup without also admitting whatever
 * script it contains, and `script-src 'self'` would block it, so that HTML
 * gets every header but the CSP.
 */
export async function withFallbackSecurityHeaders(
  response: Response,
  request: Request,
): Promise<Response> {
  if (response.headers.has('content-security-policy')) {
    return response
  }
  const headers = new Headers(response.headers)
  applySecurityHeaders(headers, request)
  let body: BodyInit | null = response.body
  if (response.body !== null && headers.get('content-type')?.includes('text/html')) {
    const bytes = await response.arrayBuffer()
    if (inlineScript.test(new TextDecoder().decode(bytes))) {
      headers.delete('content-security-policy')
    }
    body = bytes
  }
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export async function fetchHandler(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url)
  const asset = resolveAsset(pathname)
  if (asset !== null) {
    try {
      const body = await readFile(asset)
      // Static assets bypass the Start middleware chain, so the
      // shared security headers (finding 19) are applied here too.
      const headers = new Headers({
        'content-type': contentTypes[extname(asset)] ?? 'application/octet-stream',
        // Rsbuild emits content-hashed filenames under /assets/.
        'cache-control': 'public, max-age=31536000, immutable',
      })
      applySecurityHeaders(headers, request)
      return new Response(body, { headers })
    } catch {
      const headers = new Headers()
      applySecurityHeaders(headers, request)
      return new Response('Not Found', { status: 404, headers })
    }
  }
  return withFallbackSecurityHeaders(await serverEntry.fetch(request), request)
}
