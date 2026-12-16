import { createHash, createHmac } from 'node:crypto'
import {
  assertValidKey,
  CapabilitySigner,
  type PutOptions,
  type StorageAdapter,
  StorageError,
  type StoredObject,
  toBytes,
} from './index'

/**
 * S3-compatible adapter (v0.5.0): AWS S3 and S3-compatible
 * stores (MinIO, R2, Ceph) behind the `StorageAdapter`
 * interface, with no SDK dependency — requests are signed
 * directly (Signature Version 4) and sent through an injectable
 * fetch, so the adapter runs in CI against a scripted protocol
 * double while production passes the platform `fetch`.
 *
 * Addressing is path-style (`<endpoint>/<bucket>/<key>`), the
 * shape every S3-compatible store accepts. Capability URLs keep
 * the framework's HMAC scheme (shared with the embedded
 * adapters) under their own secret, independent of the S3
 * credentials.
 */
export interface S3Response {
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  arrayBuffer(): Promise<ArrayBuffer>
  text(): Promise<string>
  /**
   * Reads at most `maxBytes` of the body. When the body is longer,
   * resolves with the first `maxBytes` bytes (the prefix) rather
   * than discarding it, so anchored prefix checks (an S3 error
   * document at the start of a padded 200 body) still see it.
   */
  textUpTo(maxBytes: number): Promise<string | undefined>
  /**
   * Detailed bounded read: `bytesRead`/`truncated` from the actual
   * bytes consumed, never a re-encoded string length (lossy UTF-8
   * decoding can inflate/deflate it). Optional for injected doubles,
   * which fall back to a wider second `textUpTo` probe in `put()`.
   */
  textUpToDetailed?(
    maxBytes: number,
  ): Promise<{ text: string; bytesRead: number; truncated: boolean } | undefined>
}

export type S3Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: Uint8Array },
) => Promise<S3Response>

/**
 * Platform `Response` behind the bounded-read contract the PUT probe needs.
 * `textUpTo` cancels the body stream once it exceeds `maxBytes`, so an
 * oversized or unbounded body is never buffered beyond the bound; it
 * resolves with the already-read prefix (not `undefined`) so a padded
 * error document starting within the bound is still detected.
 */
function bindPlatformResponse(response: Response): S3Response {
  const readDetailed = async (
    maxBytes: number,
  ): Promise<{ text: string; bytesRead: number; truncated: boolean } | undefined> => {
    if (response.body === null) return { text: '', bytesRead: 0, truncated: false }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let total = 0
    let text = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total
        if (remaining > 0) {
          text += decoder.decode(value.subarray(0, remaining), { stream: true })
        }
        await reader.cancel()
        return { text, bytesRead: maxBytes, truncated: true }
      }
      total += value.byteLength
      text += decoder.decode(value, { stream: true })
    }
    return { text: text + decoder.decode(), bytesRead: total, truncated: false }
  }
  return {
    ok: response.ok,
    status: response.status,
    headers: response.headers,
    arrayBuffer: () => response.arrayBuffer(),
    text: () => response.text(),
    textUpTo: async (maxBytes) => (await readDetailed(maxBytes))?.text,
    textUpToDetailed: readDetailed,
  }
}

const platformFetch: S3Fetch = (url, init) =>
  (globalThis as { fetch: (u: string, i: unknown) => Promise<Response> })
    .fetch(url, init)
    .then(bindPlatformResponse)

export interface S3StorageOptions {
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  /** Default `https://s3.<region>.amazonaws.com`. */
  endpoint?: string
  fetch?: S3Fetch
  capabilitySecret?: string
  now?: () => Date
}

interface S3RequestOptions {
  query?: Record<string, string>
  body?: Uint8Array
  headers?: Record<string, string>
}

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function hmac(key: Uint8Array | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest()
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replaceAll(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

function encodeKey(key: string): string {
  return key.split('/').map(encodeRfc3986).join('/')
}

function amzDateTime(date: Date): { datetime: string; datestamp: string } {
  const iso = date.toISOString().replaceAll('-', '').replaceAll(':', '')
  const datetime = `${iso.slice(0, 15)}Z`
  return { datetime, datestamp: datetime.slice(0, 8) }
}

function xmlUnescape(value: string): string {
  return value.replace(
    /&(#(?:[xX][0-9a-fA-F]+|\d+)|lt|gt|quot|apos|amp);/g,
    (_m, entity: string) => {
      if (entity === 'lt') return '<'
      if (entity === 'gt') return '>'
      if (entity === 'quot') return '"'
      if (entity === 'apos') return "'"
      if (entity === 'amp') return '&'
      // F-8: out-of-range code points are a malformed-response
      // StorageError, never an uncaught RangeError from fromCodePoint.
      const codePoint =
        entity[1] === 'x' || entity[1] === 'X'
          ? Number.parseInt(entity.slice(2), 16)
          : Number(entity.slice(1))
      if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
        throw new StorageError('s3_error', `S3 list returned an invalid XML entity: &${entity};`)
      }
      return String.fromCodePoint(codePoint)
    },
  )
}

/** Reject dot-segments/backslash/NUL/slashes in a list prefix (F-16); a trailing slash (partial segment) is allowed. */
function assertValidPrefix(prefix: string): void {
  if (prefix.includes('\0') || prefix.includes('\\') || prefix.startsWith('/')) {
    throw new StorageError('invalid_key', `Invalid storage prefix: ${JSON.stringify(prefix)}`)
  }
  for (const segment of prefix.split('/')) {
    if (segment === '.' || segment === '..') {
      throw new StorageError('invalid_key', `Invalid storage prefix: ${JSON.stringify(prefix)}`)
    }
  }
}

const NS_PREFIX = String.raw`(?:[A-Za-z_][\w.-]*:)?`

/**
 * True only for an S3 error *document* (F-3/F-13): an XML
 * declaration followed by `<Error>`, or `<Error><Code>` at the
 * very start of the (trimmed) body — never a `<Error>` occurring
 * later in a legitimate payload (echoed XML, a CDATA key). The
 * check is body-anchored regardless of content-type: a 200 with
 * text/plain/octet-stream carrying an error document is still an
 * error, while binary payloads not starting with one are safe.
 */
function isS3ErrorDocument(body: string): boolean {
  const trimmed = body.replace(/^﻿/, '').trimStart()
  const errorOpen = String.raw`<${NS_PREFIX}Error(?:\s[^>]*)?>`
  if (new RegExp(String.raw`^<\?xml[^>]*\?>\s*${errorOpen}`).test(trimmed)) {
    return true
  }
  return new RegExp(String.raw`^${errorOpen}\s*<${NS_PREFIX}Code(?:\s[^>]*)?>`).test(trimmed)
}

/** Element content at `start` up to the matching close tag, resolving mixed text/CDATA (F-19): text runs are XML-unescaped, CDATA runs are literal, in order — `a<![CDATA[<b>]]>c` and `<![CDATA[x]]>tail` keep every segment. */
function readElementValue(
  xmlIn: string,
  start: number,
  tag: string,
): { value: string; after: number } {
  const ns = `(?:[A-Za-z_][\\w.-]*:)?`
  const closeAt = new RegExp(`</${ns}${tag}\\s*>`, 'y')
  let content = ''
  let textStart = start
  let i = start
  const flushText = (end: number) => {
    content += xmlUnescape(xmlIn.slice(textStart, end))
  }
  while (i < xmlIn.length) {
    if (xmlIn.startsWith('<![CDATA[', i)) {
      flushText(i)
      const end = xmlIn.indexOf(']]>', i + 9)
      if (end === -1) {
        throw new StorageError('s3_error', 'S3 list failed: malformed ListBucketResult')
      }
      content += xmlIn.slice(i + 9, end)
      i = end + 3
      textStart = i
      continue
    }
    closeAt.lastIndex = i
    const close = closeAt.exec(xmlIn)
    if (close) {
      flushText(i)
      return { value: content, after: i + close[0].length }
    }
    if (xmlIn[i] === '<') {
      // Raw '<' is markup (a nested/foreign element or stray tag), not key text: keys carry '<' only escaped (&lt;) or in CDATA.
      throw new StorageError('s3_error', 'S3 list failed: malformed ListBucketResult')
    }
    i += 1
  }
  throw new StorageError('s3_error', 'S3 list failed: malformed ListBucketResult')
}

/**
 * Values of `tag` found outside CDATA sections only: a key carried
 * as CDATA may legitimately contain literal element text such as
 * `<NextContinuationToken>fake</NextContinuationToken>`, which the
 * a raw scan would match before the real element (F-8).
 * CDATA sections are skipped while searching; a value may itself
 * be CDATA. A missing close tag (or unterminated CDATA) is a
 * malformed response, never a silently dropped value (F-9).
 */
function xmlValuesOutsideCdata(xmlIn: string, tag: string): Array<string> {
  const ns = `(?:[A-Za-z_][\\w.-]*:)?`
  const values: Array<string> = []
  const openRe = new RegExp(
    `<${ns}${tag}(?:\\s+[A-Za-z_:][\\w:.-]*(?:\\s*=\\s*(?:"[^"]*"|'[^']*'))?)*\\s*(/?)>`,
    'y',
  )
  let i = 0
  while (i < xmlIn.length) {
    if (xmlIn.startsWith('<![CDATA[', i)) {
      const end = xmlIn.indexOf(']]>', i + 9)
      if (end === -1) {
        throw new StorageError('s3_error', 'S3 list failed: malformed ListBucketResult')
      }
      i = end + 3
      continue
    }
    openRe.lastIndex = i
    const match = openRe.exec(xmlIn)
    if (!match) {
      const next = xmlIn.indexOf('<', i + 1)
      if (next === -1) break
      i = next
      continue
    }
    if (match[1] === '/') {
      values.push('')
      i = openRe.lastIndex
      continue
    }
    const { value, after } = readElementValue(xmlIn, openRe.lastIndex, tag)
    values.push(value)
    i = after
  }
  return values
}

/** Keys scoped to `<Contents>` elements only (F-6): stray `<Key>` elements elsewhere (error/extension payloads) are not object keys. CDATA sections are skipped while scanning for `</Contents>` so a key containing that text cannot truncate a segment. */
function xmlContentsKeys(xmlIn: string): Array<string> {
  const ns = `(?:[A-Za-z_][\\w.-]*:)?`
  const openRe = new RegExp(
    `<${ns}Contents(?:\\s+[A-Za-z_:][\\w:.-]*(?:\\s*=\\s*(?:"[^"]*"|'[^']*'))?)*\\s*(/?)>`,
    'g',
  )
  // Sticky regex anchored via lastIndex: no per-character slice copy (F-5, O(n^2) -> O(n)).
  const closeAtRe = new RegExp(`</${ns}Contents\\s*>`, 'y')
  const keys: Array<string> = []
  for (let match = openRe.exec(xmlIn); match !== null; match = openRe.exec(xmlIn)) {
    if (match[1] === '/') continue
    const innerStart = openRe.lastIndex
    let j = innerStart
    let innerEnd = -1
    let closeLen = 0
    while (j < xmlIn.length) {
      if (xmlIn.startsWith('<![CDATA[', j)) {
        const end = xmlIn.indexOf(']]>', j + 9)
        if (end === -1) break
        j = end + 3
        continue
      }
      closeAtRe.lastIndex = j
      const close = closeAtRe.exec(xmlIn)
      if (close) {
        innerEnd = j
        closeLen = close[0].length
        break
      }
      j += 1
    }
    if (innerEnd === -1) {
      throw new StorageError('s3_error', 'S3 list failed: malformed ListBucketResult')
    }
    keys.push(...xmlValuesOutsideCdata(xmlIn.slice(innerStart, innerEnd), 'Key'))
    openRe.lastIndex = innerEnd + closeLen
  }
  return keys
}

class S3Storage implements StorageAdapter {
  readonly #options: Required<Omit<S3StorageOptions, 'sessionToken' | 'capabilitySecret'>>
  readonly #fetch: S3Fetch
  readonly #now: () => Date
  readonly #signer: CapabilitySigner
  readonly #sessionToken: string | undefined

  constructor(options: S3StorageOptions) {
    // Bucket names that could normalize away in URL construction (F-16).
    if (
      !options.bucket ||
      options.bucket === '.' ||
      options.bucket === '..' ||
      options.bucket.includes('/') ||
      options.bucket.includes('\\') ||
      options.bucket.includes('\0')
    ) {
      throw new StorageError(
        'invalid_bucket',
        `Invalid S3 bucket: ${JSON.stringify(options.bucket)}`,
      )
    }
    // Derive the endpoint base and canonical path prefix once, from the
    // URL-normalized (percent-encoded) pathname, so the signed canonical
    // URI is byte-identical to the path actually sent.
    const endpointUrl = new URL(options.endpoint ?? `https://s3.${options.region}.amazonaws.com`)
    const pathPrefix = endpointUrl.pathname.replace(/\/+$/, '')
    // F-23/F-28: the endpoint persisted below is rebuilt from the
    // URL-normalized host (URL.host strips userinfo and default
    // ports, e.g. an explicit `:443`), and #request signs
    // parsedUrl.host of the exact URL handed to fetch.
    this.#options = {
      bucket: options.bucket,
      region: options.region,
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
      endpoint: `${endpointUrl.protocol}//${endpointUrl.host}${pathPrefix}`,
      fetch: options.fetch ?? platformFetch,
      now: options.now ?? (() => new Date()),
    }
    this.#fetch = this.#options.fetch
    this.#now = this.#options.now
    this.#signer = new CapabilitySigner(options.capabilitySecret, this.#now)
    this.#sessionToken = options.sessionToken
  }

  async #request(
    method: string,
    key: string | undefined,
    options: S3RequestOptions = {},
  ): Promise<S3Response> {
    const { bucket, region, endpoint } = this.#options
    const urlPath = `/${encodeRfc3986(bucket)}${key === undefined ? '' : `/${encodeKey(key)}`}`
    const query = options.query ?? {}
    const canonicalQuery = Object.keys(query)
      .map((name) => ({
        name,
        encName: encodeRfc3986(name),
        encValue: encodeRfc3986(query[name] ?? ''),
      }))
      .sort((a, b) =>
        a.encName < b.encName
          ? -1
          : a.encName > b.encName
            ? 1
            : a.encValue < b.encValue
              ? -1
              : a.encValue > b.encValue
                ? 1
                : a.name < b.name
                  ? -1
                  : a.name > b.name
                    ? 1
                    : 0,
      )
      .map((e) => `${e.encName}=${e.encValue}`)
      .join('&')
    // F-7/F-9: sign the host and path of the exact URL handed to
    // fetch. Parse the assembled string URL once and transmit
    // `parsed.href` (a fixed point of URL parsing), signing
    // `parsed.pathname`: platform fetch re-parses the string it
    // receives, so if the endpoint prefix carries percent-encoded
    // dot-segments (`%2e%2e`) or an encoded slash, signing the
    // raw concatenated prefix could sign one path and send
    // another. Signing the parsed pathname makes signed == sent
    // by construction. (The endpoint path prefix is folded in at construction from the one-time endpoint normalization; the parsed pathname already includes it in normalized form.)
    const parsedUrl = new URL(`${endpoint}${urlPath}${canonicalQuery ? `?${canonicalQuery}` : ''}`)
    const canonicalUri = parsedUrl.pathname
    const url = parsedUrl.href
    // F-28: sign the host of the exact URL transmitted to fetch
    // (parsedUrl.host, URL-normalized in lockstep with href), so
    // signed and transmitted authorities cannot diverge.
    const host = parsedUrl.host
    const body = options.body ?? new Uint8Array(0)
    const payloadHash = sha256Hex(body)
    const { datetime, datestamp } = amzDateTime(this.#now())

    const headers: Record<string, string> = {
      host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': datetime,
      ...(this.#sessionToken ? { 'x-amz-security-token': this.#sessionToken } : {}),
    }
    // Case-insensitive dedupe (F-13): a caller `Host`/`HOST` must not
    // duplicate the signed `host`; the endpoint host is authoritative.
    // Reject it outright instead of silently dropping it: a caller
    // relying on a forwarded Host would otherwise sign/transmit the
    // endpoint-derived host with no error surfacing the mismatch.
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      const lower = name.trim().toLowerCase()
      if (lower === '') continue
      if (lower === 'host') {
        throw new Error(
          'S3 caller-supplied Host header is not supported: the signed host is derived from the endpoint URL; configure the endpoint instead',
        )
      }
      // Transmit exactly the normalized value that is signed (F-17).
      headers[lower] = value.trim().replace(/\s+/g, ' ')
    }
    const signedNames = Object.keys(headers).sort()
    const canonicalHeaders = signedNames
      .map((name) => `${name}:${(headers[name] ?? '').trim().replace(/\s+/g, ' ')}\n`)
      .join('')
    // F-21: sign the exact query transmitted in parsedUrl.href,
    // not the pre-normalization canonicalQuery string.
    const transmittedQuery = parsedUrl.search.startsWith('?')
      ? parsedUrl.search.slice(1)
      : parsedUrl.search
    const canonicalRequest = [
      method,
      canonicalUri,
      transmittedQuery,
      canonicalHeaders,
      signedNames.join(';'),
      payloadHash,
    ].join('\n')
    const scope = `${datestamp}/${region}/s3/aws4_request`
    const stringToSign = ['AWS4-HMAC-SHA256', datetime, scope, sha256Hex(canonicalRequest)].join(
      '\n',
    )
    const signingKey = hmac(
      hmac(hmac(hmac(`AWS4${this.#options.secretAccessKey}`, datestamp), region), 's3'),
      'aws4_request',
    )
    const signature = hmac(signingKey, stringToSign).toString('hex')
    const authorization = `AWS4-HMAC-SHA256 Credential=${this.#options.accessKeyId}/${scope}, SignedHeaders=${signedNames.join(';')}, Signature=${signature}`

    // Sign `host` but do not transmit it (F-17): platform fetch
    // forbids/overrides explicit Host headers; the URL determines
    // the sent Host, and the signature covers the URL's host.
    const transmitted: Record<string, string> = { ...headers, authorization }
    delete transmitted.host
    return this.#fetch(url, {
      method,
      headers: transmitted,
      ...(options.body ? { body } : {}),
    })
  }

  async #checked(
    method: string,
    key: string | undefined,
    options?: S3RequestOptions,
  ): Promise<S3Response> {
    const response = await this.#request(method, key, options)
    // 404 is a per-object outcome only for GET/HEAD/DELETE on a
    // key; PUT (e.g. missing bucket) and bucket-level requests
    // (list, key undefined) must surface it as an error.
    const allow404 =
      key !== undefined && (method === 'GET' || method === 'HEAD' || method === 'DELETE')
    const okStatus = response.status >= 200 && response.status < 300
    if (!okStatus && !(response.status === 404 && allow404)) {
      // Never interpolate the response body (endpoint-controlled
      // text) into the error message (F-1).
      throw new StorageError(
        's3_error',
        `S3 ${method} ${key ?? this.#options.bucket} failed with HTTP ${response.status}`,
      )
    }
    return response
  }

  async put(key: string, data: Uint8Array | string, options?: PutOptions): Promise<StoredObject> {
    assertValidKey(key)
    const bytes = toBytes(data)
    const response = await this.#checked('PUT', key, {
      body: bytes,
      headers: options?.contentType ? { 'content-type': options.contentType } : {},
    })
    // Some S3-compatible stores return 200 with an <Error> body on PUT (F-20).
    // Only an anchored S3 error document counts (F-3), but probe regardless
    // of content-type: text/plain/octet-stream error documents must not
    // pass as success. Read through textUpTo (first 64 KiB, where an
    // <Error> document starts); a failed read does not fail a committed PUT.
    const probeLimit = 64 * 1024
    let putBody: string | undefined
    let probeTruncated = false
    let probeTruncationKnown = false
    try {
      if (response.textUpToDetailed) {
        const detailed = await response.textUpToDetailed(probeLimit)
        if (detailed !== undefined) {
          putBody = detailed.text
          probeTruncated = detailed.truncated
          probeTruncationKnown = true
        }
      } else {
        putBody = await response.textUpTo(probeLimit)
        if (putBody !== undefined) {
          // Bytes-read comparison for injected doubles (F-16): a wider
          // probe (+4, the max UTF-8 sequence width) returning more text
          // proves truncation at probeLimit; identical text proves the
          // whole body fit, regardless of its lossy re-encoded length.
          try {
            const wider = await response.textUpTo(probeLimit + 4)
            if (wider !== undefined) {
              probeTruncated = wider !== putBody
              probeTruncationKnown = true
            }
          } catch {
            // Fall through to the re-encoded-length heuristic below.
          }
        }
      }
    } catch {
      putBody = undefined
    }
    if (putBody !== undefined && isS3ErrorDocument(putBody)) {
      throw new StorageError('s3_error', `S3 PUT ${key} failed`)
    }
    // F-24: a probe truncated at the bound that could still be the
    // start of an error document (whitespace/BOM padding, an xml decl,
    // or an `<Error>` open whose `<Code>` lies past the bound) is
    // inconclusive — fail closed instead of passing it as success.
    // Truncation is bytes-read based (F-16), not re-encoded length.
    if (
      putBody !== undefined &&
      (probeTruncationKnown
        ? probeTruncated
        : Buffer.byteLength(putBody, 'utf8') >= probeLimit)
    ) {
      const trimmed = putBody.replace(/^﻿/, '').trimStart()
      const inconclusive =
        trimmed === '' ||
        // F-27: a lone partial tag opening at the bound ('<',
        // '<?', '<Erro' after whitespace padding, an unterminated
        // xml decl) could still be the start of an error document
        // whose <Code> lies past the probe — fail closed.
        /^<[^>]*$/.test(trimmed) ||
        /^<\?xml[^>]*$/.test(trimmed) ||
        /^<\?xml[^>]*\?>\s*(<[^>]*)?$/.test(trimmed) ||
        new RegExp(String.raw`^<\?xml[^>]*\?>\s*<${NS_PREFIX}Error(?:\s[^>]*)?>\s*(<[^>]*)?$`).test(
          trimmed,
        ) ||
        new RegExp(String.raw`^<${NS_PREFIX}Error(?:\s[^>]*)?(?:>\s*(<[^>]*)?)?$`).test(trimmed) ||
        // F-24: any truncated probe that opens an <Error> element
        // (complete open tag, optional xml decl) is inconclusive
        // regardless of the tail — non-whitespace junk/Message text
        // before a <Code> past the bound must not slip through.
        new RegExp(String.raw`^(?:<\?xml[^>]*\?>\s*)?<${NS_PREFIX}Error(?:\s[^>]*)?>`).test(trimmed)
      if (inconclusive) {
        throw new StorageError('s3_error', `S3 PUT ${key} failed`)
      }
    }
    // Prefer server timestamps when the store sends them (F-19);
    // otherwise fall back to the client clock.
    const serverDate = response.headers.get('last-modified') ?? response.headers.get('date')
    const parsedServerDate = serverDate ? new Date(serverDate) : new Date(Number.NaN)
    return {
      key,
      size: bytes.byteLength,
      contentType: options?.contentType ?? response.headers.get('content-type'),
      updatedAt: Number.isNaN(parsedServerDate.getTime()) ? this.#now() : parsedServerDate,
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    assertValidKey(key)
    const response = await this.#checked('GET', key)
    if (response.status === 404) {
      return null
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    return bytes
  }

  async delete(key: string): Promise<boolean> {
    assertValidKey(key)
    // HEAD first: real S3 DELETE is idempotent (204 for a missing
    // key), so only a HEAD distinguishes "removed" from "never
    // existed", which the StorageAdapter contract requires.
    const head = await this.#checked('HEAD', key)
    if (head.status === 404) {
      return false
    }
    const response = await this.#checked('DELETE', key)
    return response.status !== 404
  }

  async list(prefix = ''): Promise<Array<string>> {
    assertValidPrefix(prefix)
    const keys: Array<string> = []
    const seenContinuationTokens = new Set<string>()
    let continuation: string | undefined
    for (;;) {
      const response = await this.#checked('GET', undefined, {
        query: {
          'list-type': '2',
          ...(prefix ? { prefix } : {}),
          ...(continuation ? { 'continuation-token': continuation } : {}),
        },
      })
      // F-25: bounded read — an unbounded ListObjectsV2 body from a
      // compromised/buggy endpoint must never be buffered whole. A
      // body reaching the cap is truncated/error, surfaced as such.
      const maxListBytes = 16 * 1024 * 1024
      // Bytes-read truncation probe like put() (F-21): a complete body of
      // exactly maxListBytes is not truncated, and lossy re-encoding of a
      // truncated over-cap body (stripped BOM, split multibyte) cannot hide it.
      let xml: string | undefined
      let listTruncated = false
      let listTruncationKnown = false
      if (response.textUpToDetailed) {
        const detailed = await response.textUpToDetailed(maxListBytes)
        if (detailed !== undefined) {
          xml = detailed.text
          listTruncated = detailed.truncated
          listTruncationKnown = true
        }
      } else {
        // F-30: never re-read via arrayBuffer() here — for a streamed
        // Response wrapper the body may already be consumed (not
        // repeatable) and arrayBuffer() would buffer the unbounded
        // body this probe exists to bound. Use only textUpTo, with a
        // wider second probe like put(): wider text proves truncation
        // at the cap; identical text proves the whole body fit.
        // F-42: a single `textUpTo(max+1)` call only — never a wider
        // second probe (a streamed double's reads are not repeatable:
        // a truncated/empty second read would make an oversized body
        // appear complete). Truncation is `> max` on that one read, so
        // a complete body of exactly maxListBytes is accepted.
        xml = await response.textUpTo(maxListBytes + 1)
        if (xml !== undefined) {
          listTruncated = Buffer.byteLength(xml, 'utf8') > maxListBytes
          listTruncationKnown = true
        }
      }
      if (
        xml === undefined ||
        (listTruncationKnown ? listTruncated : Buffer.byteLength(xml, 'utf8') >= maxListBytes)
      ) {
        throw new StorageError('s3_error', 'S3 list failed: response too large')
      }
      if (isS3ErrorDocument(xml)) {
        throw new StorageError('s3_error', 'S3 list failed')
      }
      // A ListObjectsV2 reply must carry the ListBucketResult root
      // and an IsTruncated element (F-13): truncated/malformed XML
      // missing either is an error, never a silent partial listing.
      // (A CDATA key literally containing '<Error>' is fine here:
      // the anchored check above and the root check do not fire.)
      const rootTrimmed = xml.replace(/^﻿/, '').trimStart()
      if (
        !new RegExp(
          String.raw`^(<\?xml[^>]*\?>\s*)?<${NS_PREFIX}ListBucketResult(?:\s[^>]*)?>`,
        ).test(rootTrimmed)
      ) {
        throw new StorageError('s3_error', 'S3 list failed: malformed ListBucketResult')
      }
      const isTruncatedValues = xmlValuesOutsideCdata(xml, 'IsTruncated')
      if (isTruncatedValues.length === 0) {
        throw new StorageError(
          's3_error',
          'S3 list returned a ListBucketResult without IsTruncated',
        )
      }
      keys.push(...xmlContentsKeys(xml))
      const truncated = isTruncatedValues[0]?.trim() === 'true'
      continuation = xmlValuesOutsideCdata(xml, 'NextContinuationToken')[0]?.trim()
      if (!truncated) {
        break
      }
      if (continuation === undefined || continuation === '') {
        throw new StorageError(
          's3_error',
          'S3 list returned IsTruncated=true with no continuation token',
        )
      }
      // A repeated/unchanged token (F-16) would loop forever on the same page.
      if (seenContinuationTokens.has(continuation)) {
        throw new StorageError('s3_error', 'S3 list returned a repeated continuation token')
      }
      seenContinuationTokens.add(continuation)
    }
    return keys
      .filter((key) => key.startsWith(prefix))
      .sort((a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')))
  }

  async stat(key: string): Promise<StoredObject | null> {
    assertValidKey(key)
    const response = await this.#checked('HEAD', key)
    if (response.status === 404) {
      return null
    }
    const sizeHeader = response.headers.get('content-length')
    if (sizeHeader !== null && sizeHeader.trim() === '') {
      throw new StorageError(
        's3_error',
        `S3 stat ${key} returned an invalid content-length: ${sizeHeader}`,
      )
    }
    if (sizeHeader === null) {
      // Missing content-length is a malformed HEAD response (F-20),
      // not a 0-byte object: surface it instead of truncating size.
      throw new StorageError(
        's3_error',
        `S3 stat ${key} returned an invalid content-length: (missing)`,
      )
    }
    const trimmedSize = sizeHeader.trim()
    const size = Number(trimmedSize)
    if (!/^\d+$/.test(trimmedSize) || !Number.isSafeInteger(size) || size < 0) {
      throw new StorageError(
        's3_error',
        `S3 stat ${key} returned an invalid content-length: ${sizeHeader ?? '(missing)'}`,
      )
    }
    const parsedDate = new Date(response.headers.get('last-modified') ?? '')
    const updatedAt = Number.isNaN(parsedDate.getTime()) ? this.#now() : parsedDate
    return {
      key,
      size,
      contentType: response.headers.get('content-type'),
      updatedAt,
    }
  }

  async capabilityUrl(key: string, options?: { expiresInMs?: number }): Promise<string | null> {
    assertValidKey(key)
    return this.#signer.sign(key, options?.expiresInMs)
  }

  async verifyCapabilityUrl(url: string): Promise<{ key: string } | null> {
    return this.#signer.verify(url)
  }
}

export function createS3Storage(options: S3StorageOptions): StorageAdapter {
  return new S3Storage(options)
}
