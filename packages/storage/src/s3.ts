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
  return value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
}

function xmlValues(xml: string, tag: string): Array<string> {
  const values: Array<string> = []
  const pattern = new RegExp(`<${tag}>([^<]*)</${tag}>`, 'g')
  for (const match of xml.matchAll(pattern)) {
    values.push(xmlUnescape(match[1] ?? ''))
  }
  return values
}

class S3Storage implements StorageAdapter {
  readonly #options: Required<Omit<S3StorageOptions, 'sessionToken' | 'capabilitySecret'>>
  readonly #fetch: S3Fetch
  readonly #now: () => Date
  readonly #signer: CapabilitySigner
  readonly #sessionToken: string | undefined

  constructor(options: S3StorageOptions) {
    this.#options = {
      bucket: options.bucket,
      region: options.region,
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
      endpoint: (options.endpoint ?? `https://s3.${options.region}.amazonaws.com`).replace(
        /\/$/,
        '',
      ),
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
    const endpointUrl = new URL(endpoint)
    const prefix = endpointUrl.pathname.replace(/\/$/, '')
    const pathPrefix = prefix === '/' ? '' : prefix
    const urlPath = `/${encodeRfc3986(bucket)}${key === undefined ? '' : `/${encodeKey(key)}`}`
    const canonicalUri = `${pathPrefix}${urlPath}`
    const query = options.query ?? {}
    const canonicalQuery = Object.keys(query)
      .sort()
      .map((name) => `${encodeRfc3986(name)}=${encodeRfc3986(query[name] ?? '')}`)
      .join('&')
    const url = `${endpoint}${urlPath}${canonicalQuery ? `?${canonicalQuery}` : ''}`
    const host = endpointUrl.host
    const body = options.body ?? new Uint8Array(0)
    const payloadHash = sha256Hex(body)
    const { datetime, datestamp } = amzDateTime(this.#now())

    const headers: Record<string, string> = {
      host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': datetime,
      ...(this.#sessionToken ? { 'x-amz-security-token': this.#sessionToken } : {}),
      ...(options.headers ?? {}),
    }
    const signedNames = Object.keys(headers).sort()
    const canonicalHeaders = signedNames
      .map((name) => `${name}:${(headers[name] ?? '').trim()}\n`)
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

    return this.#fetch(url, {
      method,
      headers: { ...headers, authorization },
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
    if (!response.ok && !(response.status === 404 && allow404)) {
      const body = await response.text().catch(() => '')
      throw new StorageError(
        's3_error',
        `S3 ${method} ${key ?? this.#options.bucket} failed with HTTP ${response.status}${body ? `: ${body.slice(0, 200)}` : ''}`,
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
    if (response.status === 404) {
      throw new StorageError('s3_error', `S3 PUT ${key} failed with HTTP 404`)
    }
    return {
      key,
      size: bytes.byteLength,
      contentType: options?.contentType ?? null,
      updatedAt: this.#now(),
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    assertValidKey(key)
    const response = await this.#checked('GET', key)
    if (response.status === 404) {
      return null
    }
    return new Uint8Array(await response.arrayBuffer())
  }

  async delete(key: string): Promise<boolean> {
    assertValidKey(key)
    // Direct DELETE (idempotent in S3 terms): no HEAD pre-check,
    // so no stat/delete race and no HEAD error masking a delete.
    // Stores returning 404 for a missing key map to false; a
    // 204/200 means an object was there to remove.
    const response = await this.#checked('DELETE', key)
    return response.status !== 404
  }

  async list(prefix = ''): Promise<Array<string>> {
    const keys: Array<string> = []
    let continuation: string | undefined
    for (;;) {
      const response = await this.#checked('GET', undefined, {
        query: {
          'list-type': '2',
          ...(prefix ? { prefix } : {}),
          ...(continuation ? { 'continuation-token': continuation } : {}),
        },
      })
      const xml = await response.text()
      keys.push(...xmlValues(xml, 'Key'))
      const truncated = xmlValues(xml, 'IsTruncated')[0] === 'true'
      continuation = xmlValues(xml, 'NextContinuationToken')[0]
      if (!truncated || continuation === undefined) {
        break
      }
    }
    return keys.filter((key) => key.startsWith(prefix)).sort()
  }

  async stat(key: string): Promise<StoredObject | null> {
    assertValidKey(key)
    const response = await this.#checked('HEAD', key)
    if (response.status === 404) {
      return null
    }
    return {
      key,
      size: Number(response.headers.get('content-length') ?? 0),
      contentType: response.headers.get('content-type'),
      updatedAt: new Date(response.headers.get('last-modified') ?? this.#now().toISOString()),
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
