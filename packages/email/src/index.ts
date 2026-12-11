import { parse, type Schema, v } from '@swcstudio/validation'

/**
 * Transactional email (SPE-47628). A `Mailer` validates every
 * message on the framework validation surface, renders templates
 * whose data is schema-checked before rendering, and hands the
 * resolved message to a `MailTransport`.
 *
 * Embedded transport: capture (`createCaptureTransport`) — messages
 * are recorded in memory, fully inspectable, which is what CI and
 * app tests assert against. The SMTP transport (`./smtp`) speaks
 * the real protocol to a plain relay and is contract-tested
 * against an in-process SMTP double; provider transports (SES,
 * Resend-class APIs) implement the same one-method interface.
 */

export { createSmtpTransport, SmtpError, type SmtpTransportOptions } from './smtp'

export interface EmailMessage {
  /** One address or several. */
  to: string | ReadonlyArray<string>
  subject: string
  text?: string
  html?: string
  /** Overrides the mailer's default sender. */
  from?: string
  replyTo?: string
  headers?: Record<string, string>
}

/** A message with defaults applied and recipients normalised — what transports receive. */
export interface ResolvedEmailMessage {
  from: string
  to: Array<string>
  subject: string
  text?: string
  html?: string
  replyTo?: string
  headers: Record<string, string>
}

export interface SentEmail {
  id: string
  message: ResolvedEmailMessage
}

export interface MailTransport {
  send(message: ResolvedEmailMessage): Promise<{ id: string }>
}

export class EmailError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'EmailError'
    this.code = code
  }
}

const emailAddress = v.pipe(v.string(), v.email('Enter a valid email address'))

/** The wire contract every resolved message is validated against before a transport sees it. */
export const emailMessageSchema = v.object({
  from: emailAddress,
  to: v.pipe(v.array(emailAddress), v.minLength(1, 'At least one recipient is required')),
  subject: v.pipe(v.string(), v.minLength(1, 'Subject is required')),
  text: v.optional(v.string()),
  html: v.optional(v.string()),
  replyTo: v.optional(emailAddress),
  headers: v.optional(v.record(v.string(), v.string())),
})

export interface EmailTemplate<TData> {
  name: string
  /** The render data contract — rendering validates against it first. */
  schema: Schema<TData>
  subject(data: TData): string
  text(data: TData): string
  html?(data: TData): string
}

export function defineTemplate<TData>(template: EmailTemplate<TData>): EmailTemplate<TData> {
  return template
}

/**
 * Validate `data` against the template's schema (a
 * `ValidationError` with issue paths — never values — on failure)
 * and render subject/text/html.
 */
export async function renderTemplate<TData>(
  template: EmailTemplate<TData>,
  data: TData,
): Promise<{ subject: string; text: string; html?: string }> {
  const valid = await parse(template.schema, data)
  return {
    subject: template.subject(valid),
    text: template.text(valid),
    ...(template.html ? { html: template.html(valid) } : {}),
  }
}

export interface CaptureTransport extends MailTransport {
  /** Every message sent through this transport, in order. */
  readonly messages: Array<ResolvedEmailMessage>
  clear(): void
}

export function createCaptureTransport(): CaptureTransport {
  const messages: Array<ResolvedEmailMessage> = []
  let counter = 0
  return {
    messages,
    clear(): void {
      messages.length = 0
    },
    send(message: ResolvedEmailMessage): Promise<{ id: string }> {
      counter += 1
      messages.push(message)
      return Promise.resolve({ id: `capture-${counter}` })
    },
  }
}

export interface MailerOptions {
  transport: MailTransport
  /** Default sender for messages that do not set `from`. */
  from: string
}

export class Mailer {
  readonly #transport: MailTransport
  readonly #from: string

  constructor(options: MailerOptions) {
    this.#transport = options.transport
    this.#from = options.from
  }

  async send(message: EmailMessage): Promise<SentEmail> {
    if (message.text === undefined && message.html === undefined) {
      throw new EmailError('empty_body', 'An email needs a text or html body')
    }
    const parsed = await parse(emailMessageSchema, {
      from: message.from ?? this.#from,
      to: Array.isArray(message.to) ? [...message.to] : [message.to],
      subject: message.subject,
      text: message.text,
      html: message.html,
      replyTo: message.replyTo,
      headers: message.headers,
    })
    const resolved: ResolvedEmailMessage = { ...parsed, headers: parsed.headers ?? {} }
    const { id } = await this.#transport.send(resolved)
    return { id, message: resolved }
  }

  async sendTemplate<TData>(
    template: EmailTemplate<TData>,
    data: TData,
    message: Omit<EmailMessage, 'subject' | 'text' | 'html'>,
  ): Promise<SentEmail> {
    const rendered = await renderTemplate(template, data)
    return this.send({ ...message, ...rendered })
  }
}

export function createMailer(options: MailerOptions): Mailer {
  return new Mailer(options)
}
