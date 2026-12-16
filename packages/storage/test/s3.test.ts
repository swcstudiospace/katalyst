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
    textUpTo: (maxBytes) => Promise.resolve(new TextDecoder().decode(bytes.subarray(0, maxBytes))),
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
    // F-16: a repeated continuation token must fail instead of looping.
    let listCalls = 0
    const repeated: S3Fetch = () => {
      listCalls += 1
      return Promise.resolve(
        response(
          200,
          '<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>tok</NextContinuationToken><Contents><Key>a</Key></Contents></ListBucketResult>',
        ),
      )
    }
    const s3 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: repeated,
    })
    await expect(s3.list()).rejects.toMatchObject({ code: 's3_error' })
    expect(listCalls).toBe(2)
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
    // F-16: a nested element inside <Key> is malformed, not flattened key text.
    const nestedKey: S3Fetch = () =>
      Promise.resolve(
        response(
          200,
          '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>a<B>x</B></Key></Contents></ListBucketResult>',
          { 'content-type': 'application/xml' },
        ),
      )
    const s6 = createS3Storage({
      bucket: 'b',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      fetch: nestedKey,
    })
    await expect(s6.list()).rejects.toMatchObject({ code: 's3_error' })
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

describe('S3 PUT error-document probe with unknown length (F-14)', () => {
  const base = { bucket: 'b', region: 'us-east-1', accessKeyId: 'k', secretAccessKey: 's' }
  it('probes a chunked 200 body and rejects an S3 error document', async () => {
    const chunkedError: S3Fetch = () =>
      Promise.resolve(
        response(200, '<Error><Code>AccessDenied</Code></Error>', {
          'content-type': 'application/xml',
        }),
      )
    const s3 = createS3Storage({ ...base, fetch: chunkedError })
    await expect(s3.put('x.txt', 'hi')).rejects.toMatchObject({ code: 's3_error' })
  })
  it('rejects an oversized/padded 200 error document whose <Error><Code> prefix fits the probe bound', async () => {
    const paddedError: S3Fetch = () =>
      Promise.resolve(
        response(200, `<Error><Code>AccessDenied</Code></Error>${'x'.repeat(70_000)}`, {
          'content-type': 'application/xml',
        }),
      )
    const s3 = createS3Storage({ ...base, fetch: paddedError })
    await expect(s3.put('x.txt', 'hi')).rejects.toMatchObject({ code: 's3_error' })
    const paddedXmlDeclError: S3Fetch = () =>
      Promise.resolve(
        response(
          200,
          `<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code></Error>${'x'.repeat(70_000)}`,
          { 'content-type': 'application/xml' },
        ),
      )
    const s4 = createS3Storage({ ...base, fetch: paddedXmlDeclError })
    await expect(s4.put('x.txt', 'hi')).rejects.toMatchObject({ code: 's3_error' })
  })
  it('fails closed on a truncated probe opening <Error> with non-whitespace junk past the bound (F-24)', async () => {
    const hugeChunked: S3Fetch = () =>
      Promise.resolve(
        response(200, `<Error>${'x'.repeat(70_000)}`, { 'content-type': 'application/xml' }),
      )
    const s3 = createS3Storage({ ...base, fetch: hugeChunked })
    await expect(s3.put('x.txt', 'hi')).rejects.toMatchObject({ code: 's3_error' })
  })
  it('fails closed on a no-xml-decl <Error> padded past the probe bound (F-16)', async () => {
    const padded: S3Fetch = () =>
      Promise.resolve(
        response(200, `<Error>${' '.repeat(70_000)}<Code>AccessDenied</Code></Error>`, {
          'content-type': 'text/plain',
        }),
      )
    await expect(
      createS3Storage({ ...base, fetch: padded }).put('x.txt', 'hi'),
    ).rejects.toMatchObject({ code: 's3_error' })
    // Probe bound lands inside the '<Code' tag after the padding.
    const partial: S3Fetch = () =>
      Promise.resolve(
        response(200, `<Error>${' '.repeat(65_526)}<Code>AccessDenied</Code></Error>`),
      )
    await expect(
      createS3Storage({ ...base, fetch: partial }).put('x.txt', 'hi'),
    ).rejects.toMatchObject({ code: 's3_error' })
  })
  it('does not treat a fully-read invalid-UTF8 body as truncated by re-encoded length (F-16)', async () => {
    const binaryBody: S3Fetch = () =>
      Promise.resolve(response(200, Buffer.concat([Buffer.from('<'), Buffer.alloc(30_000, 0xff)])))
    const s3 = createS3Storage({ ...base, fetch: binaryBody })
    await expect(s3.put('x.txt', 'hi')).resolves.toMatchObject({ key: 'x.txt' })
  })
})

describe('S3 list bounded probe without textUpToDetailed (F-30)', () => {
  const base = { bucket: 'b', region: 'us-east-1', accessKeyId: 'k', secretAccessKey: 's' }
  it('never re-reads via arrayBuffer() and bounds an oversized body via textUpTo', async () => {
    let arrayBufferCalls = 0
    const streamed =
      (body: string): S3Fetch =>
      () =>
        Promise.resolve({
          ...response(200, body),
          arrayBuffer: () => {
            arrayBufferCalls += 1
            return Promise.reject(new Error('body already consumed'))
          },
        })
    const small = `<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>a</Key></Contents></ListBucketResult>`
    await expect(createS3Storage({ ...base, fetch: streamed(small) }).list()).resolves.toEqual([
      'a',
    ])
    const oversized = `<ListBucketResult><IsTruncated>false</IsTruncated>${'x'.repeat(16 * 1024 * 1024)}</ListBucketResult>`
    await expect(
      createS3Storage({ ...base, fetch: streamed(oversized) }).list(),
    ).rejects.toMatchObject({ code: 's3_error' })
    expect(arrayBufferCalls).toBe(0)
  })

  it('reads textUpTo only once for a non-repeatable streamed double (F-42)', async () => {
    const small = `<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>a</Key></Contents></ListBucketResult>`
    let calls = 0
    const fetchOnce: S3Fetch = () =>
      Promise.resolve({
        ...response(200, small),
        textUpTo: () => {
          calls += 1
          return Promise.resolve(calls === 1 ? small : '')
        },
      })
    await expect(createS3Storage({ ...base, fetch: fetchOnce }).list()).resolves.toEqual(['a'])
    expect(calls).toBe(1)
  })

  it('accepts a complete exactly-16MiB list body (F-42)', async () => {
    const max = 16 * 1024 * 1024
    const head = `<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>`
    const tail = `</Key></Contents></ListBucketResult>`
    const key = 'a'.repeat(max - Buffer.byteLength(head, 'utf8') - Buffer.byteLength(tail, 'utf8'))
    const xml = `${head}${key}${tail}`
    expect(Buffer.byteLength(xml, 'utf8')).toBe(max)
    const fetchExact: S3Fetch = () => Promise.resolve(response(200, xml))
    await expect(createS3Storage({ ...base, fetch: fetchExact }).list()).resolves.toEqual([key])
  })
})
