import { describe, expect, it } from '@rstest/core'
import { createS3Storage, type S3Fetch, type S3Response, type StorageAdapter } from '../src/index'
import { describeStorageContract } from './contract'

/**
 * S3 adapter (v0.5.0) against an in-process S3 protocol double:
 * a Map-backed fake implementing PUT/GET/HEAD/DELETE and
 * ListObjectsV2, which also asserts every request carries a
 * well-formed SigV4 Authorization header. The full shared
 * storage contract then runs against the adapter through it.
 */

interface FakeObject {
  body: Uint8Array
  contentType: string | null
  updatedAt: string
}

function response(
  status: number,
  body: Uint8Array | string = '',
  headers: Record<string, string> = {},
): S3Response {
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body
  const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => map.get(name.toLowerCase()) ?? null },
    arrayBuffer: () =>
      Promise.resolve(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      ),
    text: () => Promise.resolve(new TextDecoder().decode(bytes)),
  }
}

function createFakeS3(): { fetch: S3Fetch; requests: Array<{ method: string; url: string }> } {
  const store = new Map<string, FakeObject>()
  const requests: Array<{ method: string; url: string }> = []
  const fetch: S3Fetch = (url, init) => {
    requests.push({ method: init.method, url })
    const authorization = init.headers.authorization ?? ''
    if (
      !/^AWS4-HMAC-SHA256 Credential=test-access\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/.test(
        authorization,
      )
    ) {
      return Promise.resolve(response(403, 'bad signature'))
    }
    const parsed = new URL(url)
    const segments = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const key = segments.slice(1).join('/')
    if (init.method === 'PUT') {
      store.set(key, {
        body: init.body ?? new Uint8Array(0),
        contentType: init.headers['content-type'] ?? null,
        updatedAt: new Date().toISOString(),
      })
      return Promise.resolve(response(200))
    }
    if (init.method === 'GET' && key === '') {
      const prefix = parsed.searchParams.get('prefix') ?? ''
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort()
      const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>${keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')}</ListBucketResult>`
      return Promise.resolve(response(200, xml, { 'content-type': 'application/xml' }))
    }
    const object = store.get(key)
    if (!object) {
      return Promise.resolve(response(404, 'NoSuchKey'))
    }
    if (init.method === 'GET') {
      return Promise.resolve(response(200, object.body))
    }
    if (init.method === 'HEAD') {
      return Promise.resolve(
        response(200, '', {
          'content-length': String(object.body.byteLength),
          ...(object.contentType ? { 'content-type': object.contentType } : {}),
          'last-modified': object.updatedAt,
        }),
      )
    }
    if (init.method === 'DELETE') {
      store.delete(key)
      return Promise.resolve(response(204))
    }
    return Promise.resolve(response(405))
  }
  return { fetch, requests }
}

function makeStorage(): StorageAdapter {
  const fake = createFakeS3()
  return createS3Storage({
    bucket: 'katalyst-test',
    region: 'us-east-1',
    accessKeyId: 'test-access',
    secretAccessKey: 'test-secret',
    fetch: fake.fetch,
    capabilitySecret: 'capability-secret',
  })
}

describeStorageContract('s3 (protocol double)', makeStorage)

describe('s3 adapter signing', () => {
  it('signs deterministically for a fixed clock and changes with the secret', async () => {
    const seen: Array<string> = []
    const capture: S3Fetch = (_url, init) => {
      seen.push(init.headers.authorization ?? '')
      return Promise.resolve(response(200))
    }
    const now = () => new Date('2026-12-14T00:00:00Z')
    const a = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 'secret-a',
      fetch: capture,
      now,
    })
    const b = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 'secret-b',
      fetch: capture,
      now,
    })
    await a.put('x.txt', 'hi')
    await a.put('x.txt', 'hi')
    await b.put('x.txt', 'hi')
    expect(seen[0]).toBe(seen[1])
    expect(seen[2]).not.toBe(seen[0])
  })

  it('surfaces non-404 HTTP failures as StorageError', async () => {
    const failing: S3Fetch = () => Promise.resolve(response(500, 'boom'))
    const storage = createS3Storage({
      bucket: 'b',
      region: 'eu-west-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: failing,
    })
    await expect(storage.get('x.txt')).rejects.toMatchObject({ code: 's3_error' })
  })
})
