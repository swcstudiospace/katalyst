import { afterEach, describe, expect, it } from '@rstest/core'
import { createMailer, createSmtpTransport, SmtpError } from '../src/index'
import { type SmtpDouble, startSmtpDouble } from './smtp-double'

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
