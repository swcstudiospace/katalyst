import { describe, expect, it } from '@rstest/core'
import { createCaptureTransport, createMailer } from '../src/index'
import { describeEmailContract } from './contract'

describeEmailContract('capture transport', () => {
  const transport = createCaptureTransport()
  return {
    mailer: createMailer({ transport, from: 'no-reply@katalyst.dev' }),
    sent: () => transport.messages,
  }
})

describe('capture transport specifics', () => {
  it('issues sequential ids and clears on demand', async () => {
    const transport = createCaptureTransport()
    const mailer = createMailer({ transport, from: 'no-reply@katalyst.dev' })
    const first = await mailer.send({ to: 'a@example.com', subject: 'One', text: '1' })
    const second = await mailer.send({ to: 'a@example.com', subject: 'Two', text: '2' })
    expect(first.id).toBe('capture-1')
    expect(second.id).toBe('capture-2')
    expect(transport.messages.map((message) => message.subject)).toEqual(['One', 'Two'])
    transport.clear()
    expect(transport.messages).toEqual([])
  })
})
