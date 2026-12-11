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
