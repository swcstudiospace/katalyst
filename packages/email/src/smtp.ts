import { createConnection, type Socket } from 'node:net'
import type { MailTransport, ResolvedEmailMessage } from './index'

/**
 * The SMTP transport (SPE-47628): a minimal, dependency-free SMTP
 * client over `node:net` — EHLO, MAIL FROM, RCPT TO per recipient,
 * DATA with dot-stuffing, QUIT. It targets the plain-relay shape
 * (local test doubles, an internal relay, a provider's SMTP
 * endpoint on a trusted network). STARTTLS and SMTP AUTH are
 * deliberately not in this v1 surface; they belong to a hardened
 * transport behind the same `MailTransport` interface, and this
 * one says so rather than pretending.
 */
export interface SmtpTransportOptions {
  host: string
  port: number
  /** EHLO identifier. Default: 'katalyst.local'. */
  name?: string
  /** Per-operation socket timeout. Default: 10s. */
  timeoutMs?: number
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

  push(chunk: string): void {
    this.#buffer += chunk
    let at = this.#buffer.indexOf('\r\n')
    while (at !== -1) {
      this.#lines.push(this.#buffer.slice(0, at))
      this.#buffer = this.#buffer.slice(at + 2)
      at = this.#buffer.indexOf('\r\n')
    }
    const waiters = this.#waiters
    this.#waiters = []
    for (const wake of waiters) {
      wake()
    }
  }

  async readResponse(): Promise<SmtpResponse> {
    const collected: Array<string> = []
    for (;;) {
      while (this.#lines.length === 0) {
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

function encodeSubject(subject: string): string {
  // RFC 2047 encoded-word for non-ASCII subjects; plain otherwise.
  return /^[\x20-\x7E]*$/.test(subject)
    ? subject
    : `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`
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
    assertNoLineBreaks(value, `header ${name} value`)
  }
}

function buildPayload(message: ResolvedEmailMessage): string {
  const headers: Array<string> = [
    `From: ${message.from}`,
    `To: ${message.to.join(', ')}`,
    `Subject: ${encodeSubject(message.subject)}`,
  ]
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
      'Content-Type: text/plain; charset=utf-8',
      '',
      toCrlf(message.text),
      `--${boundary}`,
      'Content-Type: text/html; charset=utf-8',
      '',
      toCrlf(message.html),
      `--${boundary}--`,
      '',
    ].join('\r\n')
  } else if (message.html !== undefined) {
    headers.push('Content-Type: text/html; charset=utf-8')
    body = `${toCrlf(message.html)}\r\n`
  } else {
    headers.push('Content-Type: text/plain; charset=utf-8')
    body = `${toCrlf(message.text as string)}\r\n`
  }
  const raw = `${headers.join('\r\n')}\r\n\r\n${body}`
  // Dot-stuffing: a line consisting of a single dot ends DATA, so
  // leading dots are doubled.
  return raw.replace(/(^|\r\n)\./g, '$1..')
}

export function createSmtpTransport(options: SmtpTransportOptions): MailTransport {
  const name = options.name ?? 'katalyst.local'
  const timeoutMs = options.timeoutMs ?? 10_000

  async function expect(
    reader: ResponseReader,
    command: string,
    wanted: Array<number>,
  ): Promise<SmtpResponse> {
    const response = await reader.readResponse()
    if (!wanted.includes(response.code)) {
      throw new SmtpError(command, response.text, response.code)
    }
    return response
  }

  return {
    async send(message: ResolvedEmailMessage): Promise<{ id: string }> {
      validateMessageFields(message, name)
      const socket: Socket = createConnection({ host: options.host, port: options.port })
      socket.setTimeout(timeoutMs)
      const reader = new ResponseReader()
      socket.setEncoding('utf8')
      socket.on('data', (chunk: string) => reader.push(chunk))
      const failure = new Promise<never>((_resolve, reject) => {
        socket.once('error', (error) => reject(new SmtpError('CONNECT', error.message)))
        socket.once('timeout', () => {
          socket.destroy()
          reject(new SmtpError('CONNECT', `timed out after ${timeoutMs}ms`))
        })
      })
      const session = (async () => {
        try {
          await expect(reader, 'CONNECT', [220])
          socket.write(`EHLO ${name}\r\n`)
          await expect(reader, 'EHLO', [250])
          socket.write(`MAIL FROM:<${message.from}>\r\n`)
          await expect(reader, 'MAIL FROM', [250])
          for (const recipient of message.to) {
            socket.write(`RCPT TO:<${recipient}>\r\n`)
            await expect(reader, 'RCPT TO', [250, 251])
          }
          socket.write('DATA\r\n')
          await expect(reader, 'DATA', [354])
          socket.write(`${buildPayload(message)}\r\n.\r\n`)
          const accepted = await expect(reader, 'DATA-END', [250])
          socket.write('QUIT\r\n')
          socket.end()
          const idMatch = accepted.text.match(/id=([^\s]+)/)
          return { id: idMatch?.[1] ?? `smtp-${Date.now()}` }
        } catch (error) {
          // A failed session must not leak the connection: the peer
          // is left waiting for the next command otherwise.
          socket.destroy()
          throw error
        }
      })()
      return Promise.race([session, failure])
    },
  }
}
