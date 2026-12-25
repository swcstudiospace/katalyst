# @swcstudio/email

Transactional email for Katalyst (SPE-47628): a `Mailer` that
validates every message on `@swcstudio/validation`, renders
schema-checked templates, and hands off to a one-method
`MailTransport`.

```ts
import { createCaptureTransport, createMailer, defineTemplate } from '@swcstudio/email'
import { v } from '@swcstudio/validation'

const mailer = createMailer({ transport: createCaptureTransport(), from: 'no-reply@katalyst.dev' })

const welcome = defineTemplate({
  name: 'welcome',
  schema: v.object({ name: v.string() }),
  subject: (d) => `Welcome, ${d.name}`,
  text: (d) => `Hello ${d.name}`,
})
await mailer.sendTemplate(welcome, { name: 'Ada' }, { to: 'ada@example.com' })
await mailer.send({ to: 'ada@example.com', subject: 'Hi', text: 'Direct send' })
```

## Transports

- **Capture** (embedded) — records resolved messages in memory;
  what CI and app tests assert against.
- **SMTP** (`createSmtpTransport`) — a minimal dependency-free
  SMTP client (EHLO/MAIL/RCPT/DATA, dot-stuffing, RFC 2047
  subjects, multipart/alternative when both bodies exist),
  contract-tested against an in-process SMTP double over a real
  socket. Connection security is explicit: `security: 'starttls'`
  (submission port 587; fails closed if the server does not offer
  it) or `'tls'` (implicit TLS, port 465) verify the server
  certificate, `tlsOptions` passes `ca`/`servername`/`minVersion`
  to `node:tls`, and `auth: { user, pass }` sends SMTP AUTH (PLAIN,
  else LOGIN). Every message carries `Date` and `Message-ID`; a
  body that is not ASCII with lines of at most 998 characters is
  sent base64. `timeoutMs` bounds idle time (default 10s) and
  `sessionTimeoutMs` the whole send (default 60s); a connection
  closed mid-dialogue rejects. The default `security: 'none'` is the plain-relay
  shape for a trusted network, and refuses `auth` rather than send
  credentials in the clear. Not covered: OAuth2/XOAUTH2, retry on
  4xx replies, 8BITMIME negotiation.
- Provider transports (SES/Resend-class) implement `MailTransport`
  and run the shared contract in `test/contract.ts`.

Validation failures throw the framework `ValidationError` (issue
paths, never values) before any transport is touched; a message
with neither text nor html body is an `EmailError`.
