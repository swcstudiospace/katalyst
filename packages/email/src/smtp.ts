import { randomUUID } from 'node:crypto'
import { createConnection, type Socket } from 'node:net'
import { StringDecoder } from 'node:string_decoder'
import { type ConnectionOptions, connect as tlsConnect } from 'node:tls'
import type { MailTransport, ResolvedEmailMessage } from './index'

/**
 * The SMTP transport (SPE-47628): a minimal, dependency-free SMTP
 * client over `node:net` / `node:tls` — EHLO, optional STARTTLS or
 * implicit TLS, optional AUTH (PLAIN, LOGIN), MAIL FROM, RCPT TO per
 * recipient, DATA with dot-stuffing, QUIT.
 *
 * Connection security is explicit. `security: 'none'` (the default) is
 * the plain-relay shape: local test doubles or an internal relay on a
 * trusted network. Anything that reaches a provider over the internet
 * must use `'starttls'` (upgrade on the submission port, 587) or `'tls'`
 * (TLS from the first byte, 465); both verify the server certificate
 * against the system trust store unless `tlsOptions` says otherwise.
 * `'starttls'` fails closed: a server that does not offer STARTTLS is an
 * error, never a silent plaintext session. SMTP AUTH is refused over
 * `security: 'none'`, so credentials never travel in the clear.
 */
export interface SmtpTransportOptions {
  host: string
  port: number
  /** EHLO identifier. Default: 'katalyst.local'. */
  name?: string
  /** Per-operation socket timeout. Default: 10s. */
  timeoutMs?: number
  /** Deadline for one whole `send()`. Default: 60s, or `timeoutMs` if longer. */
  sessionTimeoutMs?: number
  /** `'none'` plaintext (default), `'starttls'` upgrade after EHLO, `'tls'` implicit TLS. */
  security?: 'none' | 'starttls' | 'tls'
  /** SMTP AUTH credentials (PLAIN when offered, else LOGIN). Requires `security` other than `'none'`. */
  auth?: { user: string; pass: string }
  /** Extra `node:tls` options for `'starttls'` / `'tls'`: `ca`, `servername`, `minVersion`, ... */
  tlsOptions?: ConnectionOptions
}

export class SmtpError extends Error {
  readonly code: number | undefined
  readonly command: string

  constructor(command: string, detail: string, code?: number) {
    super(`SMTP ${command} failed: ${detail}`)
    this.name = 'SmtpError'
    this.command = command
    this.code = code
  }
}

interface SmtpResponse {
  code: number
  text: string
}

/** Line-buffered response reader: SMTP replies are CRLF lines; `250-` continues, `250 ` ends. */
class ResponseReader {
  #buffer = ''
  #lines: Array<string> = []
  #waiters: Array<() => void> = []
  #failure: SmtpError | undefined

  get failure(): SmtpError | undefined {
    return this.#failure
  }

  /** The connection is gone: replies already received stay readable, then reads throw. */
  fail(error: SmtpError): void {
    this.#failure ??= error
    this.#wake()
  }

  push(chunk: string): void {
    this.#buffer += chunk
    let at = this.#buffer.indexOf('\r\n')
    while (at !== -1) {
      this.#lines.push(this.#buffer.slice(0, at))
      this.#buffer = this.#buffer.slice(at + 2)
      at = this.#buffer.indexOf('\r\n')
    }
    this.#wake()
  }

  #wake(): void {
    const waiters = this.#waiters
    this.#waiters = []
    for (const wake of waiters) {
      wake()
    }
  }

  /** True when no received byte is waiting to be consumed. */
  isIdle(): boolean {
    return this.#buffer === '' && this.#lines.length === 0
  }

  async readResponse(): Promise<SmtpResponse> {
    const collected: Array<string> = []
    for (;;) {
      while (this.#lines.length === 0) {
        if (this.#failure !== undefined) {
          throw this.#failure
        }
        await new Promise<void>((resolve) => this.#waiters.push(resolve))
      }
      const line = this.#lines.shift() as string
      collected.push(line)
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
        return { code: Number(line.slice(0, 3)), text: collected.join('\n') }
      }
      if (!/^\d{3}-/.test(line)) {
        return { code: Number(line.slice(0, 3)) || 0, text: collected.join('\n') }
      }
    }
  }
}

/** RFC 5322 line limit, excluding the CRLF. */
const MAX_LINE = 998

function encodeSubject(subject: string): string {
  if (/^[\x20-\x7E]*$/.test(subject) && subject.length <= MAX_LINE - 'Subject: '.length) {
    return subject
  }
  // RFC 2047 encoded-words, folded; each holds whole characters and at most
  // 45 bytes, keeping the word within 75 characters.
  const words: Array<string> = []
  let chunk = ''
  const flush = () => {
    words.push(`=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`)
    chunk = ''
  }
  for (const character of subject) {
    if (Buffer.byteLength(chunk + character, 'utf8') > 45) {
      flush()
    }
    chunk += character
  }
  flush()
  return words.join('\r\n ')
}

/** SMTP DATA is CRLF-delimited: normalise body line endings before assembly. */
function toCrlf(text: string): string {
  return text.replace(/\r\n|\r|\n/g, '\r\n')
}

/**
 * Envelope and header fields are interpolated into CRLF-delimited
 * protocol lines: a line break in any of them is SMTP command /
 * header injection. The service layer validates addresses, but
 * this transport is exported for direct use and does not rely on
 * its caller - every interpolated field is checked here before
 * anything reaches the socket. (SOTA-V04-02)
 */
function assertNoLineBreaks(value: string, field: string): void {
  if (value.includes('\r') || value.includes('\n')) {
    throw new SmtpError('VALIDATE', `${field} must not contain a line break`)
  }
}

function assertNoBreakoutChars(value: string, field: string, shape: string): void {
  const hasBreakoutChar = [...value].some((ch) => {
    const code = ch.codePointAt(0) as number
    return code <= 0x20 || code === 0x7f || ch === '<' || ch === '>'
  })
  if (hasBreakoutChar) {
    throw new SmtpError('VALIDATE', `${field} must be ${shape}`)
  }
}

function assertEnvelopeAddress(value: string, field: string): void {
  assertNoLineBreaks(value, field)
  // The address is interpolated into the angle-bracket literal of
  // MAIL FROM / RCPT TO (and the From / To / Reply-To headers):
  // whitespace, angle brackets or control characters would break
  // out of the literal and alter the command's parameters (e.g.
  // `a@b.dev> BODY=8BITMIME`) without any line break. The
  // framework's address contract is a bare addr-spec - the service
  // layer's schema rejects display-name forms too - so the
  // breakout characters are rejected outright. (PR #34 F-1)
  assertNoBreakoutChars(
    value,
    field,
    'a bare address (no whitespace, angle brackets or control characters)',
  )
}

const RESERVED_HEADERS = new Set([
  'from',
  'to',
  'cc',
  'bcc',
  'subject',
  'reply-to',
  'date',
  'mime-version',
  'content-type',
  'content-transfer-encoding',
])

function validateMessageFields(message: ResolvedEmailMessage, ehloName: string): void {
  // The EHLO name is interpolated into the greeting line the
  // same way (PR #34 F-4): it gets the same bare-token rule, so
  // `EHLO a b` cannot smuggle extra greeting parameters either.
  assertNoLineBreaks(ehloName, 'EHLO name')
  assertNoBreakoutChars(
    ehloName,
    'EHLO name',
    'a bare host token (no whitespace, angle brackets or control characters)',
  )
  assertEnvelopeAddress(message.from, 'from address')
  for (const recipient of message.to) {
    assertEnvelopeAddress(recipient, 'recipient address')
  }
  if (message.replyTo) {
    assertEnvelopeAddress(message.replyTo, 'reply-to address')
  }
  for (const [name, value] of Object.entries(message.headers)) {
    // RFC 7230 token characters: everything printable that is
    // not a separator - so `X_Custom_Header` and friends stay
    // valid, while space / colon / CR / LF (the injection
    // characters) stay rejected. (PR #34 F-8)
    if (!/^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(name)) {
      throw new SmtpError('VALIDATE', `header name ${JSON.stringify(name)} is not a valid token`)
    }
    // The transport writes these itself; a caller-supplied copy would give the
    // message duplicate or conflicting values (e.g. two Subjects, a hidden Bcc).
    if (RESERVED_HEADERS.has(name.toLowerCase())) {
      throw new SmtpError(
        'VALIDATE',
        `header ${name} is set by the transport and cannot be overridden`,
      )
    }
    assertNoLineBreaks(value, `header ${name} value`)
  }
}

/**
 * One body part: its headers, a blank line, then the content. ASCII with short
 * lines goes as is; anything else is base64, which is 7-bit and line-bounded.
 */
function encodePart(
  subtype: 'plain' | 'html',
  content: string,
): [type: string, encoding: string, blank: string, content: string] {
  const text = toCrlf(content)
  const ascii = Buffer.byteLength(text, 'utf8') === text.length && !text.includes('\0')
  const plain = ascii && text.split('\r\n').every((line) => line.length <= MAX_LINE)
  return [
    `Content-Type: text/${subtype}; charset=utf-8`,
    `Content-Transfer-Encoding: ${plain ? '7bit' : 'base64'}`,
    '',
    plain
      ? text
      : Buffer.from(text, 'utf8')
          .toString('base64')
          .replace(/.{76}(?=.)/g, '$&\r\n'),
  ]
}

function buildPayload(message: ResolvedEmailMessage, ehloName: string): string {
  const to = `To: ${message.to.join(', ')}`
  const headers: Array<string> = [
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `From: ${message.from}`,
    to.length <= MAX_LINE ? to : `To: ${message.to.join(',\r\n ')}`,
    `Subject: ${encodeSubject(message.subject)}`,
  ]
  if (!Object.keys(message.headers).some((name) => name.toLowerCase() === 'message-id')) {
    const domain = message.from.slice(message.from.lastIndexOf('@') + 1) || ehloName
    headers.push(`Message-ID: <${randomUUID()}@${domain}>`)
  }
  if (message.replyTo) {
    headers.push(`Reply-To: ${message.replyTo}`)
  }
  for (const [name, value] of Object.entries(message.headers)) {
    headers.push(`${name}: ${value}`)
  }
  headers.push('MIME-Version: 1.0')

  let body: string
  if (message.text !== undefined && message.html !== undefined) {
    const boundary = `katalyst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`)
    body = [
      `--${boundary}`,
      ...encodePart('plain', message.text),
      `--${boundary}`,
      ...encodePart('html', message.html),
      `--${boundary}--`,
      '',
    ].join('\r\n')
  } else {
    const [type, encoding, , content] =
      message.html !== undefined
        ? encodePart('html', message.html)
        : encodePart('plain', message.text as string)
    headers.push(type, encoding)
    body = `${content}\r\n`
  }
  const raw = `${headers.join('\r\n')}\r\n\r\n${body}`
  // Dot-stuffing: a line consisting of a single dot ends DATA, so
  // leading dots are doubled.
  return raw.replace(/(^|\r\n)\./g, '$1..')
}

export function createSmtpTransport(options: SmtpTransportOptions): MailTransport {
  const name = options.name ?? 'katalyst.local'
  const timeoutMs = options.timeoutMs ?? 10_000
  const security = options.security ?? 'none'
  const sessionTimeoutMs = options.sessionTimeoutMs ?? Math.max(60_000, timeoutMs)
  const { auth } = options
  if (auth !== undefined) {
    if (security === 'none') {
      throw new SmtpError(
        'CONFIG',
        'SMTP AUTH is refused over a plaintext connection: set security to "starttls" or "tls"',
      )
    }
    for (const [value, field] of [
      [auth.user, 'auth user'],
      [auth.pass, 'auth password'],
    ] as const) {
      assertNoLineBreaks(value, field)
      if (value.includes('\0')) {
        throw new SmtpError('VALIDATE', `${field} must not contain a NUL character`)
      }
    }
  }
  const tlsFor = (extra: ConnectionOptions): ConnectionOptions => ({
    servername: options.host,
    ...options.tlsOptions,
    ...extra,
  })

  return {
    async send(message: ResolvedEmailMessage): Promise<{ id: string }> {
      validateMessageFields(message, name)
      let socket: Socket =
        security === 'tls'
          ? tlsConnect(tlsFor({ host: options.host, port: options.port }))
          : createConnection({ host: options.host, port: options.port })
      let reader = new ResponseReader()
      // Bytes are decoded here, not with `socket.setEncoding`: STARTTLS wraps the
      // very same socket, and a string decoder on the raw socket would corrupt
      // the TLS records it reads.
      const watch = (target: Socket): void => {
        const decoder = new StringDecoder('utf8')
        target.setTimeout(timeoutMs)
        target.on('data', (chunk: Buffer) => reader.push(decoder.write(chunk)))
        target.on('error', (error) => reader.fail(new SmtpError('CONNECT', error.message)))
        target.once('timeout', () => {
          reader.fail(new SmtpError('CONNECT', `timed out after ${timeoutMs}ms`))
          target.destroy()
        })
        // A clean close raises neither of the above.
        const closed = () =>
          reader.fail(new SmtpError('CONNECT', 'the server closed the connection'))
        target.once('end', closed)
        target.once('close', closed)
      }
      watch(socket)

      const expect = async (command: string, wanted: Array<number>): Promise<SmtpResponse> => {
        const response = await reader.readResponse()
        if (!wanted.includes(response.code)) {
          throw new SmtpError(command, response.text, response.code)
        }
        return response
      }
      const ehlo = async (): Promise<SmtpResponse> => {
        socket.write(`EHLO ${name}\r\n`)
        return expect('EHLO', [250])
      }
      const authenticate = async (
        capabilities: string,
        credentials: { user: string; pass: string },
      ) => {
        const mechanisms =
          /^250[ -]AUTH[ =](.+)$/im.exec(capabilities)?.[1]?.toUpperCase().split(/\s+/) ?? []
        const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64')
        if (mechanisms.includes('PLAIN')) {
          socket.write(`AUTH PLAIN ${b64(`\0${credentials.user}\0${credentials.pass}`)}\r\n`)
          await expect('AUTH', [235])
        } else if (mechanisms.includes('LOGIN')) {
          socket.write('AUTH LOGIN\r\n')
          await expect('AUTH', [334])
          socket.write(`${b64(credentials.user)}\r\n`)
          await expect('AUTH', [334])
          socket.write(`${b64(credentials.pass)}\r\n`)
          await expect('AUTH', [235])
        } else {
          throw new SmtpError('AUTH', 'the server offers no supported mechanism (PLAIN, LOGIN)')
        }
      }

      // The idle timeout restarts on every byte; this bounds the whole session.
      const deadline = setTimeout(() => {
        reader.fail(new SmtpError('CONNECT', `session exceeded ${sessionTimeoutMs}ms`))
        socket.destroy()
      }, sessionTimeoutMs)

      try {
        await expect('CONNECT', [220])
        let capabilities = await ehlo()
        if (security === 'starttls') {
          if (!/^250[ -]STARTTLS\s*$/im.test(capabilities.text)) {
            throw new SmtpError(
              'STARTTLS',
              'the server does not offer STARTTLS; refusing to continue in plaintext',
            )
          }
          socket.write('STARTTLS\r\n')
          await expect('STARTTLS', [220])
          // Anything the peer sent after its 220 arrived in plaintext and must
          // never be read as part of the encrypted session.
          if (!reader.isIdle()) {
            throw new SmtpError('STARTTLS', 'unexpected data received before the TLS handshake')
          }
          const plain = socket
          plain.removeAllListeners('data')
          plain.removeAllListeners('timeout')
          plain.setTimeout(0)
          reader = new ResponseReader()
          socket = tlsConnect(tlsFor({ socket: plain }))
          watch(socket)
          await new Promise<void>((resolve, reject) => {
            socket.once('secureConnect', () => resolve())
            socket.once('close', () => reject(reader.failure))
          })
          capabilities = await ehlo()
        }
        if (auth !== undefined) {
          await authenticate(capabilities.text, auth)
        }
        socket.write(`MAIL FROM:<${message.from}>\r\n`)
        await expect('MAIL FROM', [250])
        for (const recipient of message.to) {
          socket.write(`RCPT TO:<${recipient}>\r\n`)
          await expect('RCPT TO', [250, 251])
        }
        socket.write('DATA\r\n')
        await expect('DATA', [354])
        socket.write(`${buildPayload(message, name)}\r\n.\r\n`)
        const accepted = await expect('DATA-END', [250])
        socket.write('QUIT\r\n')
        socket.end()
        const idMatch = accepted.text.match(/id=([^\s]+)/)
        return { id: idMatch?.[1] ?? `smtp-${Date.now()}` }
      } catch (error) {
        // A failed session must not leak the connection: the peer
        // is left waiting for the next command otherwise.
        socket.destroy()
        throw error
      } finally {
        clearTimeout(deadline)
      }
    },
  }
}
