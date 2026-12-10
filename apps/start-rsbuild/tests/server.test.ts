import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from '@rstest/core'
import { fetchHandler, resolveAsset } from '../host'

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
})
