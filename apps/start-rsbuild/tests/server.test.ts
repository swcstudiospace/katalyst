import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from '@rstest/core'
import { fetchHandler, resolveAsset, withFallbackSecurityHeaders } from '../host'

// v0.3 Phase 4 hardening tests for the production host's static handler.
// The SSR fallthrough itself is proven over HTTP in START-SPIKE.md; here
// we assert the consumer-visible static behaviour: traversal is refused
// before any filesystem touch, real hashed assets are served immutably,
// and missing assets 404 instead of falling through to SSR.
//
// Reconstructed 2026-12-10 after the original file was truncated by a
// realm-side write (it was uncommitted, so no git blob existed).
// Assertions re-derived from apps/start-rsbuild/host.ts as shipped.

const clientAssetsDir = join(import.meta.dirname, '..', 'dist', 'client', 'assets')

describe('resolveAsset', () => {
  it('refuses traversal before any filesystem touch', () => {
    expect(resolveAsset('/assets/../server/index.js')).toBeNull()
    expect(resolveAsset('/assets/%2e%2e/server/index.js')).toBeNull()
    expect(resolveAsset('/assets/..%2fserver/index.js')).toBeNull()
    expect(resolveAsset('/assets/js\\..\\secret.js')).toBeNull()
  })

  it('returns null for non-asset paths and empty asset paths', () => {
    expect(resolveAsset('/')).toBeNull()
    expect(resolveAsset('/some/page')).toBeNull()
    expect(resolveAsset('/assets/')).toBeNull()
    expect(resolveAsset('/assets//')).toBeNull()
  })

  it('resolves a plain asset path inside the client dist', () => {
    const resolved = resolveAsset('/assets/js/index.abc123.js')
    expect(resolved).not.toBeNull()
    expect(resolved?.endsWith(join('js', 'index.abc123.js'))).toBe(true)
    expect(resolved?.includes('dist')).toBe(true)
  })
})

describe('fetchHandler', () => {
  it('serves a missing asset as 404 instead of falling through to SSR', async () => {
    const response = await fetchHandler(
      new Request('http://localhost/assets/js/does-not-exist-000000.js'),
    )
    expect(response.status).toBe(404)
    expect(await response.text()).toBe('Not Found')
  })

  it('serves a real hashed asset immutably with its content type', async () => {
    const files = (await readdir(join(clientAssetsDir, 'js'))).filter((name) =>
      name.endsWith('.js'),
    )
    expect(files.length).toBeGreaterThan(0)
    const name = files[0] as string
    const response = await fetchHandler(new Request(`http://localhost/assets/js/${name}`))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('immutable')
    expect(response.headers.get('content-type')).toContain('javascript')
    const body = await response.arrayBuffer()
    expect(body.byteLength).toBeGreaterThan(0)
  })

  it('SSR sends a per-request CSP nonce that tags every inline script', async () => {
    // Returns the nonce the response's CSP admits, after checking every
    // inline script in its HTML carries exactly that nonce.
    const ssrNonce = async (response: Response) => {
      expect(response.status).toBe(200)
      const nonce = /'nonce-([^']+)'/.exec(
        response.headers.get('content-security-policy') ?? '',
      )?.[1]
      expect(nonce).toBeDefined()
      const html = await response.text()
      // Start's hydration data ships as inline scripts; each must carry the
      // nonce or the browser refuses it under script-src.
      const inlineScripts = [...html.matchAll(/<script(?![^>]*\ssrc=)([^>]*)>/g)]
      expect(inlineScripts.length).toBeGreaterThan(0)
      for (const script of inlineScripts) {
        expect(script[1]).toContain(`nonce="${nonce}"`)
      }
      // The client reads the nonce back from this meta tag.
      expect(html).toContain(`content="${nonce}"`)
      return nonce
    }

    // The second response's HTML must carry its own nonce, not the first's:
    // this fails if the router (which reads the nonce when built) is ever
    // cached across requests, by getRouter() or by Start itself.
    const first = await ssrNonce(await fetchHandler(new Request('http://localhost/')))
    const second = await ssrNonce(await fetchHandler(new Request('http://localhost/')))
    expect(second).not.toBe(first)
  })
})

describe('withFallbackSecurityHeaders', () => {
  const request = new Request('http://localhost/missing')

  it('returns a response that already carries the middleware CSP untouched', async () => {
    const response = new Response('ok', {
      headers: { 'content-security-policy': "script-src 'self' 'nonce-abc'" },
    })
    expect(await withFallbackSecurityHeaders(response, request)).toBe(response)
  })

  it('gives a non-HTML response that bypassed the chain the nonce-less CSP', async () => {
    const response = await withFallbackSecurityHeaders(
      new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } }),
      request,
    )
    expect(response.status).toBe(404)
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self';")
    expect(await response.text()).toBe('Not Found')
  })

  it('gives HTML without inline scripts the nonce-less CSP', async () => {
    const html = '<html><body><script src="/assets/js/a.js"></script>Not Found</body></html>'
    const response = await withFallbackSecurityHeaders(
      new Response(html, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } }),
      request,
    )
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self';")
    expect(await response.text()).toBe(html)
  })

  it('withholds the nonce-less CSP from HTML whose inline scripts it would block', async () => {
    const html = '<html><body><script>window.__hydrate = 1</script>Error</body></html>'
    const response = await withFallbackSecurityHeaders(
      new Response(html, { status: 500, headers: { 'content-type': 'text/html' } }),
      request,
    )
    expect(response.status).toBe(500)
    expect(response.headers.has('content-security-policy')).toBe(false)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(await response.text()).toBe(html)
  })
})
