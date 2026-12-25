import { createServer } from 'node:net'
import { afterEach, describe, expect, it } from '@rstest/core'
import { createMailer, createSmtpTransport, SmtpError } from '../src/index'
import { createTlsMaterial, type SmtpDouble, startSmtpDouble } from './smtp-double'

let double: SmtpDouble | undefined

afterEach(async () => {
  await double?.close()
  double = undefined
})

describe('smtp transport against the in-process double', () => {
  it('delivers a text message over a real socket, headers and body intact', async () => {
    double = await startSmtpDouble()
    const mailer = createMailer({
      transport: createSmtpTransport({ host: '127.0.0.1', port: double.port }),
      from: 'no-reply@katalyst.dev',
    })
    const sent = await mailer.send({
      to: ['ada@example.com', 'grace@example.com'],
      subject: 'Welcome',
      text: 'Hello both',
    })
    expect(sent.id).toBe('double-1')
    expect(double.received).toHaveLength(1)
    const mail = double.received[0]
    expect(mail?.mailFrom).toBe('no-reply@katalyst.dev')
    expect(mail?.rcptTo).toEqual(['ada@example.com', 'grace@example.com'])
    expect(mail?.data).toContain('Subject: Welcome')
    expect(mail?.data).toContain('To: ada@example.com, grace@example.com')
    expect(mail?.data).toContain('Hello both')
    expect(mail?.data).toContain('Content-Type: text/plain; charset=utf-8')
  })

  it('sends multipart/alternative when both bodies exist, dot-stuffing intact', async () => {
    double = await startSmtpDouble()
    const mailer = createMailer({
      transport: createSmtpTransport({ host: '127.0.0.1', port: double.port }),
      from: 'no-reply@katalyst.dev',
    })
    await mailer.send({
      to: 'ada@example.com',
      subject: 'Both bodies',
      text: 'plain version\n.hidden line',
      html: '<p>html version</p>',
    })
    const data = double.received[0]?.data ?? ''
    expect(data).toContain('multipart/alternative')
    expect(data).toContain('plain version')
    expect(data).toContain('<p>html version</p>')
    // The leading-dot line was stuffed, so DATA did not end early.
    expect(data).toContain('..hidden line')
  })

  it('refuses CR/LF in envelope and header fields before opening the socket (SOTA-V04-02)', async () => {
    double = await startSmtpDouble()
    // Direct transport use: no service-layer validation in front,
    // so the transport itself is the last line of defence.
    const transport = createSmtpTransport({ host: '127.0.0.1', port: double.port })
    const base = {
      from: 'no-reply@katalyst.dev',
      to: ['ada@example.com'],
      subject: 'Hi',
      text: 'x',
      headers: {},
    }
    await expect(
      transport.send({ ...base, from: 'a@b.dev\r\nRCPT TO:<victim@example.com>' }),
    ).rejects.toBeInstanceOf(SmtpError)
    await expect(
      transport.send({ ...base, headers: { 'X-Note': 'ok\r\nBcc: victim@example.com' } }),
    ).rejects.toBeInstanceOf(SmtpError)
    await expect(transport.send({ ...base, headers: { 'Bad Name': 'v' } })).rejects.toBeInstanceOf(
      SmtpError,
    )
    // Headers the transport writes itself cannot be duplicated or overridden,
    // whatever the casing. (SOTA MAIL-03)
    for (const reserved of ['Subject', 'bcc', 'FROM', 'Content-Type', 'mime-version', 'Date']) {
      await expect(transport.send({ ...base, headers: { [reserved]: 'x' } })).rejects.toMatchObject(
        { name: 'SmtpError', command: 'VALIDATE' },
      )
    }
    expect(double?.received ?? []).toHaveLength(0)
    // Angle-bracket breakout needs no line break: the address is
    // interpolated into MAIL FROM:<...> / RCPT TO:<...>, so
    // whitespace and brackets are rejected as well. (PR #34 F-1)
    await expect(
      transport.send({ ...base, from: 'a@b.dev> BODY=8BITMIME' }),
    ).rejects.toBeInstanceOf(SmtpError)
    await expect(transport.send({ ...base, to: ['ada@ example.com'] })).rejects.toBeInstanceOf(
      SmtpError,
    )
    // The EHLO greeting line gets the same bare-token rule.
    // (PR #34 F-4)
    const badEhlo = createSmtpTransport({
      host: '127.0.0.1',
      port: double.port,
      name: 'host extra',
    })
    await expect(badEhlo.send(base)).rejects.toBeInstanceOf(SmtpError)
    // Nothing was ever written to the peer.
    expect(double.received).toHaveLength(0)
  })

  it('neutralises a CR/LF subject into encoded-word form; RFC-token header names stay valid', async () => {
    double = await startSmtpDouble()
    const transport = createSmtpTransport({ host: '127.0.0.1', port: double.port })
    // The subject invariant (PR #34 F-7): encodeSubject emits the
    // raw subject only when every character is printable ASCII;
    // a CR/LF forces the RFC 2047 base64 form, so no header line
    // can be injected through the subject either.
    const sent = await transport.send({
      from: 'no-reply@katalyst.dev',
      to: ['ada@example.com'],
      subject: 'Hi\r\nBcc: victim@example.com',
      text: 'x',
      headers: { X_Custom_Header: 'yes' },
    })
    expect(sent.id).toBe('double-1')
    const mail = double.received[0]
    expect(mail?.data).not.toContain('\r\nBcc:')
    expect(mail?.data).toContain('Subject: =?UTF-8?B?')
    expect(mail?.data).toContain('X_Custom_Header: yes')
  })

  it('surfaces a recipient rejection as an SmtpError with the reply code', async () => {
    double = await startSmtpDouble({ rejectRcpt: true })
    const mailer = createMailer({
      transport: createSmtpTransport({ host: '127.0.0.1', port: double.port }),
      from: 'no-reply@katalyst.dev',
    })
    await expect(
      mailer.send({ to: 'ghost@example.com', subject: 'Hi', text: 'x' }),
    ).rejects.toBeInstanceOf(SmtpError)
    await expect(
      mailer.send({ to: 'ghost@example.com', subject: 'Hi', text: 'x' }),
    ).rejects.toMatchObject({ code: 550, command: 'RCPT TO' })
  })
})

describe('smtp transport security (MAIL-01)', () => {
  const tlsMaterial = createTlsMaterial()
  const trust = { ca: tlsMaterial.cert }
  const message = { to: 'ada@example.com', subject: 'Secure', text: 'over the wire' }
  const mailer = (transport: ReturnType<typeof createSmtpTransport>) =>
    createMailer({ transport, from: 'no-reply@katalyst.dev' })

  it('delivers over implicit TLS', async () => {
    double = await startSmtpDouble({ implicitTls: tlsMaterial })
    const sent = await mailer(
      createSmtpTransport({
        host: '127.0.0.1',
        port: double.port,
        security: 'tls',
        tlsOptions: trust,
      }),
    ).send(message)
    expect(sent.id).toBe('double-1')
    expect(double.received[0]?.tls).toBe(true)
  })

  it('upgrades with STARTTLS before sending the envelope', async () => {
    double = await startSmtpDouble({ startTls: tlsMaterial })
    await mailer(
      createSmtpTransport({
        host: '127.0.0.1',
        port: double.port,
        security: 'starttls',
        tlsOptions: trust,
      }),
    ).send(message)
    expect(double.received[0]?.tls).toBe(true)
    expect(double.commands.indexOf('STARTTLS')).toBeLessThan(
      double.commands.findIndex((c) => c.startsWith('MAIL FROM')),
    )
  })

  it('refuses to continue in plaintext when STARTTLS is not offered', async () => {
    double = await startSmtpDouble()
    await expect(
      mailer(
        createSmtpTransport({ host: '127.0.0.1', port: double.port, security: 'starttls' }),
      ).send(message),
    ).rejects.toMatchObject({ name: 'SmtpError', command: 'STARTTLS' })
    expect(double.commands.some((c) => c.startsWith('MAIL FROM'))).toBe(false)
    expect(double.received).toHaveLength(0)
  })

  it('rejects a server certificate the client does not trust', async () => {
    double = await startSmtpDouble({ implicitTls: tlsMaterial })
    await expect(
      mailer(createSmtpTransport({ host: '127.0.0.1', port: double.port, security: 'tls' })).send(
        message,
      ),
    ).rejects.toMatchObject({ name: 'SmtpError', command: 'CONNECT' })
    expect(double.received).toHaveLength(0)
  })

  it('authenticates with AUTH PLAIN after the TLS upgrade', async () => {
    double = await startSmtpDouble({
      startTls: tlsMaterial,
      auth: { user: 'ada', pass: 'correct horse' },
    })
    await mailer(
      createSmtpTransport({
        host: '127.0.0.1',
        port: double.port,
        security: 'starttls',
        tlsOptions: trust,
        auth: { user: 'ada', pass: 'correct horse' },
      }),
    ).send(message)
    expect(double.received[0]?.authUser).toBe('ada')
  })

  it('falls back to AUTH LOGIN when PLAIN is not offered', async () => {
    double = await startSmtpDouble({
      implicitTls: tlsMaterial,
      auth: { user: 'ada', pass: 'correct horse', mechanisms: ['LOGIN'] },
    })
    await mailer(
      createSmtpTransport({
        host: '127.0.0.1',
        port: double.port,
        security: 'tls',
        tlsOptions: trust,
        auth: { user: 'ada', pass: 'correct horse' },
      }),
    ).send(message)
    expect(double.received[0]?.authUser).toBe('ada')
  })

  it('surfaces a rejected password as an AUTH error and sends nothing', async () => {
    double = await startSmtpDouble({
      implicitTls: tlsMaterial,
      auth: { user: 'ada', pass: 'correct horse' },
    })
    await expect(
      mailer(
        createSmtpTransport({
          host: '127.0.0.1',
          port: double.port,
          security: 'tls',
          tlsOptions: trust,
          auth: { user: 'ada', pass: 'wrong' },
        }),
      ).send(message),
    ).rejects.toMatchObject({ name: 'SmtpError', command: 'AUTH', code: 535 })
    expect(double.received).toHaveLength(0)
  })

  it('refuses credentials over a plaintext connection', () => {
    expect(() =>
      createSmtpTransport({
        host: '127.0.0.1',
        port: 25,
        auth: { user: 'ada', pass: 'correct horse' },
      }),
    ).toThrow(/plaintext/)
  })
})

describe('smtp message format', () => {
  const deliver = async (body: { text?: string; html?: string }) => {
    double = await startSmtpDouble()
    const mailer = createMailer({
      transport: createSmtpTransport({ host: '127.0.0.1', port: double.port }),
      from: 'no-reply@katalyst.dev',
    })
    await mailer.send({ to: 'ada@example.com', subject: 'Format', ...body })
    return double.received[0]?.data ?? ''
  }

  it('carries Date and Message-ID', async () => {
    const data = await deliver({ text: 'hello' })
    expect(data).toMatch(/^Date: \w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} \+0000\r$/m)
    expect(data).toMatch(/^Message-ID: <[^@\s]+@katalyst\.dev>\r$/m)
  })

  it('sends non-ASCII and over-long bodies as base64 with bounded lines', async () => {
    for (const text of ['Grüße — ✓', 'x'.repeat(2000)]) {
      const data = await deliver({ text })
      expect(data).toContain('Content-Transfer-Encoding: base64')
      expect(data.split('\r\n').every((line) => line.length <= 998)).toBe(true)
      const encoded = data.slice(data.indexOf('\r\n\r\n') + 4)
      expect(Buffer.from(encoded, 'base64').toString('utf8')).toBe(text)
      await double?.close()
    }
    double = undefined
  })
})

describe('smtp sessions that cannot finish', () => {
  const sendTo = async (
    onConnection: Parameters<typeof createServer>[1],
    options: { sessionTimeoutMs?: number },
  ) => {
    const server = createServer(onConnection)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0
    try {
      await createSmtpTransport({ host: '127.0.0.1', port, ...options }).send({
        from: 'no-reply@katalyst.dev',
        to: ['ada@example.com'],
        subject: 'Hi',
        text: 'x',
        headers: {},
      })
    } finally {
      server.close()
    }
  }

  it('rejects when the server closes mid-dialogue', async () => {
    await expect(
      sendTo((socket) => {
        socket.write('220 ready\r\n')
        socket.once('data', () => socket.end())
      }, {}),
    ).rejects.toMatchObject({ name: 'SmtpError', message: /closed the connection/ })
  })

  it('rejects at the session deadline when replies only trickle', async () => {
    await expect(
      sendTo(
        (socket) => {
          const drip = setInterval(() => socket.write('220-still here\r\n'), 10)
          socket.on('close', () => clearInterval(drip))
          socket.on('error', () => undefined)
        },
        { sessionTimeoutMs: 100 },
      ),
    ).rejects.toMatchObject({ name: 'SmtpError', message: /session exceeded/ })
  })
})
