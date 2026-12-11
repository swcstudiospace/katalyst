import { describe, expect, it } from '@rstest/core'
import { ValidationError, v } from '@swcstudio/validation'
import { defineTemplate, EmailError, type Mailer, type ResolvedEmailMessage } from '../src/index'

/**
 * The email contract suite (SPE-47628): every transport behind a
 * `Mailer` must pass these tests — validation happens before the
 * transport, defaults are applied, templates render through their
 * schemas. The capture transport runs them here; the SMTP
 * transport's protocol behaviour is proven separately against the
 * in-process double (smtp.test.ts).
 */
export function describeEmailContract(
  name: string,
  make: () => { mailer: Mailer; sent: () => Array<ResolvedEmailMessage> },
): void {
  describe(`email contract: ${name}`, () => {
    it('sends a validated message with defaults applied', async () => {
      const { mailer, sent } = make()
      const result = await mailer.send({
        to: 'ada@example.com',
        subject: 'Welcome',
        text: 'Hello Ada',
      })
      expect(result.id).toBeTruthy()
      expect(sent()).toHaveLength(1)
      expect(sent()[0]).toMatchObject({
        from: 'no-reply@katalyst.dev',
        to: ['ada@example.com'],
        subject: 'Welcome',
        text: 'Hello Ada',
      })
      expect(result.message).toEqual(sent()[0])
    })

    it('rejects invalid recipients and empty bodies before the transport', async () => {
      const { mailer, sent } = make()
      await expect(
        mailer.send({ to: 'not-an-email', subject: 'Hi', text: 'x' }),
      ).rejects.toBeInstanceOf(ValidationError)
      await expect(mailer.send({ to: [], subject: 'Hi', text: 'x' })).rejects.toBeInstanceOf(
        ValidationError,
      )
      await expect(mailer.send({ to: 'ada@example.com', subject: 'Hi' })).rejects.toBeInstanceOf(
        EmailError,
      )
      expect(sent()).toHaveLength(0)
    })

    it('renders templates through their schema, and refuses bad data', async () => {
      const { mailer, sent } = make()
      const welcome = defineTemplate({
        name: 'welcome',
        schema: v.object({ name: v.pipe(v.string(), v.minLength(1)) }),
        subject: (data) => `Welcome, ${data.name}`,
        text: (data) => `Hello ${data.name}, your account is ready.`,
        html: (data) => `<p>Hello ${data.name}</p>`,
      })
      await mailer.sendTemplate(welcome, { name: 'Ada' }, { to: 'ada@example.com' })
      expect(sent()[0]?.subject).toBe('Welcome, Ada')
      expect(sent()[0]?.html).toBe('<p>Hello Ada</p>')
      await expect(
        mailer.sendTemplate(welcome, { name: '' }, { to: 'ada@example.com' }),
      ).rejects.toBeInstanceOf(ValidationError)
      expect(sent()).toHaveLength(1)
    })

    it('passes custom headers and reply-to through untouched', async () => {
      const { mailer, sent } = make()
      await mailer.send({
        to: ['a@example.com', 'b@example.com'],
        subject: 'Report',
        text: 'attached',
        replyTo: 'team@katalyst.dev',
        headers: { 'X-Campaign': 'onboarding' },
      })
      expect(sent()[0]?.to).toEqual(['a@example.com', 'b@example.com'])
      expect(sent()[0]?.replyTo).toBe('team@katalyst.dev')
      expect(sent()[0]?.headers).toEqual({ 'X-Campaign': 'onboarding' })
    })
  })
}
