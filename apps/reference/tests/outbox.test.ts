import { describe, expect, it } from '@rstest/core'
import { projectOutboxFor } from '../src/outbox'

const SELF = 'demo@reference.katalyst.dev'
const OTHER = 'other@example.com'

describe('outbox projection', () => {
  it('shows only messages addressed to the reader, as that recipient receives them', () => {
    const projected = projectOutboxFor(
      [
        {
          from: 'no-reply@reference.katalyst.dev',
          to: [OTHER, 'Demo@Reference.Katalyst.dev', 'third@example.com'],
          subject: 'shared',
          text: 'shared body',
          replyTo: OTHER,
          headers: { cc: 'secret-cc@example.com', bcc: 'secret-bcc@example.com' },
        },
        {
          from: 'no-reply@reference.katalyst.dev',
          to: [SELF],
          subject: 'reply to me',
          replyTo: 'DEMO@reference.katalyst.dev',
          headers: {},
        },
        {
          from: 'no-reply@reference.katalyst.dev',
          to: [OTHER],
          subject: 'not mine',
          headers: {},
        },
      ],
      SELF,
    )

    expect(projected).toEqual([
      {
        from: 'no-reply@reference.katalyst.dev',
        to: ['Demo@Reference.Katalyst.dev'],
        subject: 'shared',
        text: 'shared body',
        html: undefined,
        replyTo: undefined,
      },
      {
        from: 'no-reply@reference.katalyst.dev',
        to: [SELF],
        subject: 'reply to me',
        text: undefined,
        html: undefined,
        replyTo: 'DEMO@reference.katalyst.dev',
      },
    ])
    const serialized = JSON.stringify(projected)
    expect(serialized).not.toContain(OTHER)
    expect(serialized).not.toContain('third@example.com')
    expect(serialized).not.toContain('secret-cc@example.com')
    expect(serialized).not.toContain('secret-bcc@example.com')
  })
})
