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
    // Streaming body like platform fetch (F-19): bounded readers
    // must never fall back to text() on a non-streaming double.
    body: {
      getReader: () => {
        let sent = false
        return {
          read: () => {
            if (sent) return Promise.resolve({ done: true as const })
            sent = true
            return Promise.resolve({ done: false as const, value: bytes })
          },
          cancel: () => Promise.resolve(),
        }
      },
    },
  } as unknown as S3Response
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

  it('PUT 404 throws and delete is HEAD-backed so missing keys return false (F-10)', async () => {
    const notFound: S3Fetch = () => Promise.resolve(response(404, 'NoSuchBucket'))
    const s1 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: notFound,
    })
    await expect(s1.put('x.txt', 'hi')).rejects.toMatchObject({ code: 's3_error' })
    // Real S3 DELETE returns 204 even for missing keys; HEAD decides.
    const missing: S3Fetch = (_url, init) => {
      if (init.method === 'HEAD') return Promise.resolve(response(404))
      if (init.method === 'DELETE') return Promise.resolve(response(204))
      return Promise.resolve(response(200))
    }
    const s2 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: missing,
    })
    await expect(s2.delete('x.txt')).resolves.toBe(false)
    const present: S3Fetch = (_url, init) => {
      if (init.method === 'HEAD')
        return Promise.resolve(response(200, '', { 'content-length': '2' }))
      if (init.method === 'DELETE') return Promise.resolve(response(204))
      return Promise.resolve(response(200))
    }
    const s3 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: present,
    })
    await expect(s3.delete('x.txt')).resolves.toBe(true)
  })

  it('list throws on embedded Error XML and on truncated-without-token (F-9)', async () => {
    const errorXml: S3Fetch = () =>
      Promise.resolve(response(200, '<Error><Code>AccessDenied</Code></Error>'))
    const s1 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: errorXml,
    })
    await expect(s1.list()).rejects.toMatchObject({ code: 's3_error' })
    const truncated: S3Fetch = () =>
      Promise.resolve(
        response(200, '<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>'),
      )
    const s2 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: truncated,
    })
    await expect(s2.list()).rejects.toMatchObject({ code: 's3_error' })
  })

  it('put/list anchored error-document checks (F-3/F-13)', async () => {
    const okXmlBody: S3Fetch = () =>
      Promise.resolve(
        response(200, '<Result><Error>not an s3 error</Error></Result>', {
          'content-type': 'application/xml',
        }),
      )
    const s1 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: okXmlBody,
    })
    await expect(s1.put('x.txt', 'hi')).resolves.toMatchObject({ key: 'x.txt' })
    const errDoc: S3Fetch = () =>
      Promise.resolve(
        response(200, '<?xml version="1.0"?><Error><Code>AccessDenied</Code></Error>', {
          'content-type': 'application/xml',
          'content-length': '100',
        }),
      )
    const s2 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: errDoc,
    })
    await expect(s2.put('x.txt', 'hi')).rejects.toMatchObject({ code: 's3_error' })
    // F-20: chunked/absent content-length must still probe — a
    // 200 Error document with no declared length is a failed PUT.
    const chunkedErr: S3Fetch = () =>
      Promise.resolve(
        response(200, '<?xml version="1.0"?><Error><Code>AccessDenied</Code></Error>', {
          'content-type': 'application/xml',
        }),
      )
    const sChunked = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: chunkedErr,
    })
    await expect(sChunked.put('x.txt', 'hi')).rejects.toMatchObject({ code: 's3_error' })
    // F-21: an oversize declared list page fails closed.
    const oversizeList: S3Fetch = () =>
      Promise.resolve(
        response(200, '<ListBucketResult/>', {
          'content-type': 'application/xml',
          'content-length': String(32 * 1024 * 1024),
        }),
      )
    const sList = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: oversizeList,
    })
    await expect(sList.list()).rejects.toMatchObject({ code: 's3_error' })
    // F-7: a large XML 200 body is not read, and a failed body read
    // does not fail a server-committed PUT.
    const largeBody: S3Fetch = () =>
      Promise.resolve({
        ...response(200, 'x'.repeat(70_000), {
          'content-type': 'application/xml',
          'content-length': '70000',
        }),
        text: () => Promise.reject(new Error('must not read large body')),
      })
    const sLarge = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: largeBody,
    })
    await expect(sLarge.put('x.txt', 'hi')).resolves.toMatchObject({ key: 'x.txt' })
    const brokenBody: S3Fetch = () =>
      Promise.resolve({
        ...response(200, '<Result/>', { 'content-type': 'application/xml' }),
        text: () => Promise.reject(new Error('connection reset')),
      })
    const sBroken = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: brokenBody,
    })
    await expect(sBroken.put('x.txt', 'hi')).resolves.toMatchObject({ key: 'x.txt' })
    const cdataKey: S3Fetch = () =>
      Promise.resolve(
        response(
          200,
          '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key><![CDATA[<Error>x]]></Key></Contents></ListBucketResult>',
          { 'content-type': 'application/xml' },
        ),
      )
    const s3 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: cdataKey,
    })
    await expect(s3.list()).resolves.toEqual(['<Error>x'])
    const noTruncated: S3Fetch = () =>
      Promise.resolve(
        response(200, '<ListBucketResult><Contents><Key>a</Key></Contents></ListBucketResult>', {
          'content-type': 'application/xml',
        }),
      )
    const s4 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: noTruncated,
    })
    await expect(s4.list()).rejects.toMatchObject({ code: 's3_error' })
    // F-6: only <Key> under <Contents> is an object key.
    const strayKey: S3Fetch = () =>
      Promise.resolve(
        response(
          200,
          '<ListBucketResult><Key>phantom</Key><IsTruncated>false</IsTruncated><Contents><Key>real</Key></Contents><Extension><Key>also-phantom</Key></Extension></ListBucketResult>',
          { 'content-type': 'application/xml' },
        ),
      )
    const s5 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: strayKey,
    })
    await expect(s5.list()).resolves.toEqual(['real'])
  })

  it('encodes bucket and includes endpoint prefix in signed path (F-8)', async () => {
    const seen: Array<string> = []
    const capture: S3Fetch = (url) => {
      seen.push(url)
      return Promise.resolve(response(200))
    }
    const storage = createS3Storage({
      bucket: 'my bucket',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      endpoint: 'https://example.test:9000/prefix',
      fetch: capture,
    })
    await storage.put('a b.txt', 'hi')
    expect(seen[0]).toBe('https://example.test:9000/prefix/my%20bucket/a%20b.txt')
  })

  it('signs and sends the URL-parsed path for encoded-dot endpoint prefixes (F-9)', async () => {
    const seen: Array<string> = []
    const capture: S3Fetch = (url) => {
      seen.push(url)
      return Promise.resolve(response(200))
    }
    const storage = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      endpoint: 'https://example.test/%2e%2e/prefix%2f',
      fetch: capture,
    })
    await storage.put('x.txt', 'hi')
    // Transmitted URL is a fixed point of URL parsing (fetch
    // re-parses it), so the signed parsed pathname is the sent path.
    expect(seen[0]).toBe(new URL(seen[0] as string).href)
    expect(seen[0]).toBe(new URL('https://example.test/%2e%2e/prefix%2f/b/x.txt').href)
  })

  it('stat throws when content-length is stripped (F-20)', async () => {
    const noLength: S3Fetch = (_url, init) => {
      if (init.method === 'HEAD') return Promise.resolve(response(200, '', {}))
      return Promise.resolve(response(200))
    }
    const storage = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: noLength,
    })
    await expect(storage.stat('x.txt')).rejects.toMatchObject({ code: 's3_error' })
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

  it('signs host without transmitting it, decides errors by status, and parses CDATA keys (F-21/F-23/F-24)', async () => {
    let seenHeaders: Record<string, string> = {}
    const capture: S3Fetch = (_url, init) => {
      seenHeaders = init.headers
      return Promise.resolve(response(200))
    }
    const s1 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: capture,
    })
    await s1.put('x.txt', 'hi')
    expect(seenHeaders.host).toBeUndefined()
    expect(seenHeaders.authorization).toContain('SignedHeaders=host')
    const lyingOk: S3Fetch = () => Promise.resolve({ ...response(500, 'boom'), ok: true })
    const s2 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: lyingOk,
    })
    await expect(s2.get('x.txt')).rejects.toMatchObject({ code: 's3_error' })
    const cdata: S3Fetch = () =>
      Promise.resolve(
        response(
          200,
          '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key><![CDATA[a<b]]></Key></Contents><Contents><Key>&amp;lt;</Key></Contents></ListBucketResult>',
        ),
      )
    const s3 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: cdata,
    })
    await expect(s3.list()).resolves.toEqual(['&lt;', 'a<b'])
  })

  it('put probes oversize-declared Error prefix; list bounded-read rejects oversize stream (F-16/F-17)', async () => {
    const errBody = `<?xml version="1.0"?><Error><Code>AccessDenied</Code></Error>${'x'.repeat(70_000)}`
    const oversizeErr: S3Fetch = () =>
      Promise.resolve(response(200, errBody, { 'content-type': 'application/xml', 'content-length': String(errBody.length) }))
    const s1 = createS3Storage({ bucket: 'b', region: 'us-east-1', accessKeyId: 'k', secretAccessKey: 's', fetch: oversizeErr })
    await expect(s1.put('x.txt', 'hi')).rejects.toMatchObject({ code: 's3_error' })
    let cancelled = false
    const streaming: S3Fetch = () =>
      Promise.resolve({
        ...response(200, '', { 'content-type': 'application/xml' }),
        body: {
          getReader: () => ({
            read: () => Promise.resolve({ done: false, value: new Uint8Array(17 * 1024 * 1024) }),
            cancel: () => { cancelled = true; return Promise.resolve() },
          }),
        },
        text: () => Promise.reject(new Error('must not text() unbounded body')),
      } as unknown as S3Response)
    const s2 = createS3Storage({ bucket: 'b', region: 'us-east-1', accessKeyId: 'k', secretAccessKey: 's', fetch: streaming })
    await expect(s2.list()).rejects.toMatchObject({ code: 's3_error' })
    expect(cancelled).toBe(true)
    // F-16/F-18: a non-streaming chunked response (no body reader, no
    // content-length) parses for list() and a 200 <Error> PUT fails.
    const nonStreaming = (body: string): S3Fetch = () =>
      Promise.resolve({
        ...response(200, body, { 'content-type': 'application/xml' }),
        body: undefined,
      } as unknown as S3Response)
    const sList2 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: nonStreaming(
        '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>a.txt</Key></Contents></ListBucketResult>',
      ),
    })
    await expect(sList2.list()).resolves.toEqual(['a.txt'])
    const sPut2 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: nonStreaming('<?xml version="1.0"?><Error><Code>AccessDenied</Code></Error>'),
    })
    await expect(sPut2.put('x.txt', 'hi')).rejects.toMatchObject({ code: 's3_error' })
  })

  it('resolves mixed text/CDATA list values (F-19)', async () => {
    const mixed: S3Fetch = () =>
      Promise.resolve(
        response(
          200,
          '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>a<![CDATA[<b>]]>c</Key></Contents><Contents><Key><![CDATA[x]]>tail</Key></Contents></ListBucketResult>',
          { 'content-type': 'application/xml' },
        ),
      )
    const s = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: mixed,
    })
    await expect(s.list()).resolves.toEqual(['a<b>c', 'xtail'])
  })
})
