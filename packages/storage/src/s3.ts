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
  /** Optional streaming body (platform fetch); readers fall back to `arrayBuffer()` when absent. */
  body?: {
    getReader(): {
      read(): Promise<{ done: boolean; value?: Uint8Array }>
      cancel(): Promise<void>
    }
  }
}

export type S3Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: Uint8Array },
) => Promise<S3Response>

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

/** Upper bound for one ListObjectsV2 XML page (F-21): 1000 keys/page keeps legitimate pages far below this. */
const MAX_LIST_RESPONSE_BYTES = 16 * 1024 * 1024

/** F-20: total bounds across all list() pages, so a server returning endless distinct continuation tokens cannot accumulate unbounded keys/tokens in memory. */
const MAX_LIST_TOTAL_KEYS = 1_000_000
const MAX_LIST_PAGES = 10_000
const MAX_LIST_TOTAL_BYTES = 256 * 1024 * 1024

/**
 * True only for an S3 error *document* (F-3/F-13): an XML
 * declaration followed by `<Error>`, or `<Error><Code>` at the
 * very start of the (trimmed) body — never a `<Error>` occurring
 * later in a legitimate payload (echoed XML, a CDATA key). A
 * present non-XML content-type also rules it out, so binary /
 * non-XML 200 bodies are never misclassified (callers should
 * skip reading those bodies entirely).
 */
function isS3ErrorDocument(body: string, contentType: string | null): boolean {
  if (
    contentType !== null &&
    contentType.trim() !== '' &&
    !contentType.toLowerCase().includes('xml')
  ) {
    return false
  }
  const trimmed = body.replace(/^﻿/, '').trimStart()
  const errorOpen = String.raw`<${NS_PREFIX}Error(?:\s[^>]*)?>`
  if (new RegExp(String.raw`^<\?xml[^>]*\?>\s*${errorOpen}`).test(trimmed)) {
    return true
  }
  return new RegExp(String.raw`^${errorOpen}\s*<${NS_PREFIX}Code(?:\s[^>]*)?>`).test(trimmed)
}

/** Read at most `maxBytes` of a response body (F-16/F-17): streams via getReader when available (cancelling past the bound, never materialising an unbounded body), else falls back to text() sliced to the bound. */
async function readBodyPrefix(response: S3Response, maxBytes: number): Promise<string> {
  const body = (response as { body?: { getReader?: unknown } }).body
  if (body && typeof body.getReader === 'function') {
    const reader = (body.getReader as () => {
      read(): Promise<{ done: boolean; value?: Uint8Array }>
      cancel(): Promise<void>
    }).call(body)
    const chunks: Array<Uint8Array> = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined)
          break
        }
      }
    }
    const all = new Uint8Array(total)
    let off = 0
    for (const c of chunks) {
      all.set(c, off)
      off += c.byteLength
    }
    return new TextDecoder().decode(all.slice(0, maxBytes))
  }
  // Non-streaming fallback (F-16): an honestly declared oversize
  // body fails closed before text() materialises it; otherwise the
  // byte-length check below bounds what is returned (a lying
  // content-length is still caught after the read, never before a
  // caller scans unbounded text).
  // Non-streaming fallback (F-15/F-16): `body` is optional with a
  // documented arrayBuffer() fallback, so a missing/invalid (or
  // oversize) declared length must not fail before arrayBuffer()
  // is tried — a conforming chunked non-streaming fetch may omit
  // content-length. This is a prefix probe: read via the guaranteed
  // arrayBuffer() and slice to the bound; the caller only scans
  // the bounded prefix.
  void declaredContentLength(response)
  const bytes = new Uint8Array(await response.arrayBuffer())
  return new TextDecoder().decode(bytes.slice(0, maxBytes))
}

/** Parsed content-length, or null when absent/invalid (invalid is handled by callers that must fail closed on it). */
function declaredContentLength(response: S3Response): number | null {
  const header = response.headers.get('content-length')
  if (header === null || header.trim() === '') return null
  const n = Number(header)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Read a whole body bounded by `maxBytes` (F-17): throws past the bound without materialising it when streaming; text() fallback is length-checked by the caller. */
async function readBodyBounded(response: S3Response, maxBytes: number): Promise<string> {
  const body = (response as { body?: { getReader?: unknown } }).body
  if (body && typeof body.getReader === 'function') {
    const reader = (body.getReader as () => {
      read(): Promise<{ done: boolean; value?: Uint8Array }>
      cancel(): Promise<void>
    }).call(body)
    const chunks: Array<Uint8Array> = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined)
          throw new StorageError('s3_error', 'S3 list failed: response exceeds maximum size')
        }
        chunks.push(value)
      }
    }
    const all = new Uint8Array(total)
    let off = 0
    for (const c of chunks) {
      all.set(c, off)
      off += c.byteLength
    }
    return new TextDecoder().decode(all)
  }
  // Non-streaming fallback (F-16): reject an honestly declared
  // oversize body before text() materialises it, and byte-check the
  // result inside this function (not only in the list() caller).
  const declaredBounded = declaredContentLength(response)
  // F-16: an honestly declared oversize body fails closed before
  // materialising; a missing/invalid length on a conforming
  // non-streaming fetch (optional `body`, arrayBuffer() fallback)
  // must still be read — the actual byte-length check below bounds
  // what is returned, so a small chunked list response parses.
  if (declaredBounded !== null && declaredBounded > maxBytes) {
    throw new StorageError('s3_error', 'S3 list failed: response exceeds maximum size')
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > maxBytes) {
    throw new StorageError('s3_error', 'S3 list failed: response exceeds maximum size')
  }
  return new TextDecoder().decode(bytes)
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
      flushText(i)
      content += '<'
      i += 1
      textStart = i
      continue
    }
    i += 1
  }
  throw new StorageError('s3_error', 'S3 list failed: malformed ListBucketResult')
}

function xmlValues(xmlIn: string, tag: string): Array<string> {
  // Scanner (not one regex): attributes may contain quoted '>',
  // and a key containing ']]>' arrives as split CDATA sections
  // (`]]]]><![CDATA[>`) that must be concatenated, not truncated.
  // Prefixed tags (`<s3:Key>`) are accepted in the open pattern.
  const ns = `(?:[A-Za-z_][\\w.-]*:)?`
  const values: Array<string> = []
  const openRe = new RegExp(
    `<${ns}${tag}(?:\\s+[A-Za-z_:][\\w:.-]*(?:\\s*=\\s*(?:"[^"]*"|'[^']*'))?)*\\s*(/?)>`,
    'g',
  )
  for (let match = openRe.exec(xmlIn); match !== null; match = openRe.exec(xmlIn)) {
    if (match[1] === '/') {
      values.push('')
      continue
    }
    const { value, after } = readElementValue(xmlIn, openRe.lastIndex, tag)
    values.push(value)
    openRe.lastIndex = after
  }
  return values
}

/**
 * Values of `tag` found outside CDATA sections only: a key carried
 * as CDATA may legitimately contain literal element text such as
 * `<NextContinuationToken>fake</NextContinuationToken>`, which the
 * raw scan in xmlValues would match before the real element (F-8).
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
    keys.push(...xmlValues(xmlIn.slice(innerStart, innerEnd), 'Key'))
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
  readonly #pathPrefix: string
  readonly #host: string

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
    this.#pathPrefix = pathPrefix
    // Preserve an explicitly-written default port (F-15): URL.host
    // normalizes `:443` away, but fetch sends that Host when the
    // URL carries it — sign exactly the authority transmitted.
    // Sign exactly the URL-normalized host: URL parsing strips
    // userinfo and default ports, matching the Host platform
    // fetch derives from the URL string handed to it.
    this.#host = endpointUrl.host
    this.#options = {
      bucket: options.bucket,
      region: options.region,
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
      endpoint: `${endpointUrl.protocol}//${endpointUrl.host}${pathPrefix}`,
      fetch: options.fetch ?? ((globalThis as { fetch: S3Fetch }).fetch as S3Fetch),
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
    // by construction. (#pathPrefix is retained from the
    // constructor's one-time endpoint normalization; the parsed
    // pathname already includes it in normalized form.)
    const parsedUrl = new URL(`${endpoint}${urlPath}${canonicalQuery ? `?${canonicalQuery}` : ''}`)
    const canonicalUri = parsedUrl.pathname
    const url = parsedUrl.href
    const host = this.#host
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
    const canonicalRequest = [
      method,
      canonicalUri,
      canonicalQuery,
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
    // Only an anchored S3 error document counts (F-3): a legitimate
    // XML/binary 200 body mentioning <Error> anywhere is a success,
    // and a non-XML content-type body is never read as text at all.
    // F-7: never force a full buffered read of a large XML 200 body
    // (an error document is small; bound the probe by content-length),
    // and a failed body read must not turn a server-committed PUT
    // into a StorageError.
    const putContentType = response.headers.get('content-type')
    const looksXml =
      putContentType === null ||
      putContentType.trim() === '' ||
      putContentType.toLowerCase().includes('xml')
    // F-22: some stores return a text/html error page (or an XML
    // error document mislabelled text/html) with 200 on PUT.
    const looksHtml = putContentType?.toLowerCase().includes('html') ?? false
    const lengthHeader = response.headers.get('content-length')
    const declaredLength =
      lengthHeader === null || lengthHeader.trim() === '' ? Number.NaN : Number(lengthHeader)
    // F-20: an honestly declared oversize body skips the probe
    // (an error document is small), but chunked/absent/invalid
    // length must still probe — otherwise a 200 Error document
    // with no content-length reports success for a failed PUT.
    // Only the anchored prefix matters, so probe at most 64KiB.
    void declaredLength
    // F-16: probe the prefix regardless of declared length — a
    // 200 <Error> document may declare a chunked/oversize length.
    // readBodyPrefix bounds the read to 64KiB (streaming when
    // available), so a large legitimate body is never fully read.
    if (looksXml || looksHtml) {
      let putBody: string | undefined
      try {
        putBody = await readBodyPrefix(response, 64 * 1024)
      } catch {
        // F-18: fail closed — a body that cannot be read cannot be
        // cleared of being a 200 <Error>/HTML error document, so a
        // rejected PUT must not resolve as a successful StoredObject.
        throw new StorageError('s3_error', `S3 PUT ${key} failed`)
      }
      // For text/html, ignore the (mis)label for the anchored XML
      // check (F-22) and also treat an anchored HTML document as an
      // error page: a real PUT 200 body is empty, never an HTML page.
      const htmlError =
        looksHtml &&
        putBody !== undefined &&
        /^(<!doctype\s+html|<html[\s>])/i.test(putBody.replace(/^﻿/, '').trimStart())
      if (
        putBody !== undefined &&
        (htmlError || isS3ErrorDocument(putBody, looksHtml ? null : putContentType))
      ) {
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
    let continuation: string | undefined
    const seenContinuationTokens = new Set<string>()
    let listPages = 0
    let listTotalBytes = 0
    for (;;) {
      // F-20: page/total bounds checked before each further page.
      listPages += 1
      if (listPages > MAX_LIST_PAGES || keys.length > MAX_LIST_TOTAL_KEYS) {
        throw new StorageError('s3_error', 'S3 list failed: result exceeds maximum size')
      }
      const requestedToken = continuation
      const response = await this.#checked('GET', undefined, {
        query: {
          'list-type': '2',
          ...(prefix ? { prefix } : {}),
          ...(continuation ? { 'continuation-token': continuation } : {}),
        },
      })
      // Bound the page before reading/parsing (F-21): an invalid
      // or oversize declared length fails closed without a read,
      // and an over-bound actual body is rejected before any
      // XML scanner runs over it.
      const listLengthHeader = response.headers.get('content-length')
      const declaredListLength =
        listLengthHeader === null || listLengthHeader.trim() === ''
          ? Number.NaN
          : Number(listLengthHeader)
      // F-16: only an honestly declared oversize length fails closed
      // here; a missing/invalid length falls through to the bounded
      // read, which byte-checks the actual body (a small chunked
      // non-streaming list response must parse).
      if (declaredListLength > MAX_LIST_RESPONSE_BYTES) {
        throw new StorageError('s3_error', 'S3 list failed: response exceeds maximum size')
      }
      // F-17: bounded read — an unbounded/chunked body is rejected
      // past MAX_LIST_RESPONSE_BYTES without first materialising it
      // via an unconditional text() when streaming is available.
      const xml = await readBodyBounded(response, MAX_LIST_RESPONSE_BYTES)
      if (xml.length > MAX_LIST_RESPONSE_BYTES) {
        throw new StorageError('s3_error', 'S3 list failed: response exceeds maximum size')
      }
      if (isS3ErrorDocument(xml, response.headers.get('content-type'))) {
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
      listTotalBytes += xml.length
      if (listTotalBytes > MAX_LIST_TOTAL_BYTES) {
        throw new StorageError('s3_error', 'S3 list failed: result exceeds maximum size')
      }
      const pageKeys = xmlContentsKeys(xml)
      if (keys.length + pageKeys.length > MAX_LIST_TOTAL_KEYS) {
        throw new StorageError('s3_error', 'S3 list failed: result exceeds maximum size')
      }
      keys.push(...pageKeys)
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
      // Progress guard (F-20): a repeated/echoed token would page
      // forever accumulating duplicates; fail instead of looping.
      if (continuation === requestedToken || seenContinuationTokens.has(continuation)) {
        throw new StorageError(
          's3_error',
          'S3 list returned a repeated continuation token (no progress)',
        )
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
