import { describe, expect, it } from '@rstest/core'
import { createObservability, type LogRecord, redactValue } from '../src/index'

function capture() {
  const records: Array<LogRecord> = []
  return { records, sink: (record: LogRecord) => records.push(record) }
}

const fixedNow = () => new Date('2026-12-11T00:00:00.000Z')

describe('createObservability', () => {
  it('emits structured records with merged child context', () => {
    const { records, sink } = capture()
    const { logger } = createObservability({ sink, now: fixedNow })
    logger.child({ requestId: 'req-1' }).info('hello', { route: '/docs' })
    expect(records).toEqual([
      {
        time: '2026-12-11T00:00:00.000Z',
        level: 'info',
        message: 'hello',
        context: { requestId: 'req-1', route: '/docs' },
      },
    ])
  })

  it('drops records below minLevel', () => {
    const { records, sink } = capture()
    const { logger } = createObservability({ sink, minLevel: 'warn', now: fixedNow })
    logger.debug('quiet')
    logger.info('quiet too')
    logger.warn('loud')
    expect(records.map((record) => record.level)).toEqual(['warn'])
  })

  it('is zero-config safe: defaults work and never throw', () => {
    const observability = createObservability()
    expect(() => observability.logger.info('boot')).not.toThrow()
    expect(() => observability.reportError(new Error('boom'))).not.toThrow()
    expect(() => observability.reportError('a string failure')).not.toThrow()
  })

  it('survives a throwing sink and a circular context', () => {
    const { logger, reportError } = createObservability({
      sink: () => {
        throw new Error('sink down')
      },
    })
    const circular: Record<string, unknown> = { name: 'loop' }
    circular.self = circular
    expect(() => logger.error('still safe', circular)).not.toThrow()
    expect(() => reportError(new Error('x'), circular)).not.toThrow()
  })

  it('routes reportError through the logger when no reporter is plugged in', () => {
    const { records, sink } = capture()
    const { reportError } = createObservability({ sink, now: fixedNow })
    reportError(new TypeError('bad input'), { route: '/submit' })
    expect(records).toHaveLength(1)
    expect(records[0]?.level).toBe('error')
    expect(records[0]?.context).toMatchObject({
      errorName: 'TypeError',
      errorMessage: 'bad input',
      route: '/submit',
    })
  })

  it('hands the plugged-in reporter the error and redacted context', () => {
    const seen: Array<{ error: unknown; context?: Record<string, unknown> }> = []
    const { reportError } = createObservability({
      sink: () => {},
      reporter: (error, context) => seen.push({ error, context }),
    })
    const failure = new Error('kaput')
    reportError(failure, { sessionToken: 'abc123' })
    expect(seen[0]?.error).toBe(failure)
    expect(seen[0]?.context).toEqual({ sessionToken: '[redacted]' })
  })
})

describe('secret redaction (planted secret)', () => {
  it('a planted secret never reaches the sink, at any depth', () => {
    const { records, sink } = capture()
    const { logger, reportError } = createObservability({ sink, now: fixedNow })
    const secret = 'sk-live-planted-secret-value'
    logger.info('login attempt', {
      user: 'ada',
      password: secret,
      nested: { apiToken: secret, deep: [{ authorization: `Bearer ${secret}` }] },
      note: 'ordinary field stays',
    })
    reportError(new Error('auth failed'), { session_cookie: secret })
    const emitted = JSON.stringify(records)
    expect(emitted).not.toContain(secret)
    expect(emitted).not.toContain('Bearer')
    expect(emitted).toContain('[redacted]')
    expect(emitted).toContain('ordinary field stays')
    expect(emitted).toContain('ada')
  })

  it('redactValue honours caller-added key patterns', () => {
    const redacted = redactValue({ internalRef: 'keep-out', other: 1 }, ['internalref'])
    expect(redacted).toEqual({ internalRef: '[redacted]', other: 1 })
  })
})

describe('SOTA-V06 redaction hardening', () => {
  it('does not mislabel a shared non-circular reference as [circular]', () => {
    const shared = { x: 1, nested: { y: 2 } }
    expect(redactValue({ a: shared, b: shared })).toEqual({ a: shared, b: shared })
  })

  it('redacts secret keys on class instances and serialises Errors', () => {
    class Cfg {
      apiKey = 'sk-live-instance'
      name = 'ok'
    }
    const err = Object.assign(new Error('boom'), { apiToken: 'sk-live-err' })
    const out = redactValue({ cfg: new Cfg(), err }) as Record<string, Record<string, unknown>>
    expect(out.cfg).toEqual({ apiKey: '[redacted]', name: 'ok' })
    expect(out.err?.name).toBe('Error')
    expect(out.err?.message).toBe('boom')
    expect(JSON.stringify(out)).not.toContain('sk-live')
  })

  it('redacts auth/session/jwt/bearer/credential/private key families', () => {
    const out = redactValue({
      authHeader: 'a',
      sessionId: 'b',
      jwt: 'c',
      bearer: 'd',
      credentialRef: 'e',
      privateKey: 'f',
    }) as Record<string, unknown>
    expect(Object.values(out).every((entry) => entry === '[redacted]')).toBe(true)
  })

  it('never drops a record because context holds a BigInt', () => {
    const { records, sink } = capture()
    const { logger } = createObservability({ sink, now: fixedNow })
    logger.info('big', { size: BigInt(10), sentinel: 'ok' })
    expect(records).toHaveLength(1)
    expect(records[0]?.context?.sentinel).toBe('ok')
  })

  it('survives an async sink that rejects', async () => {
    const { logger } = createObservability({
      sink: async () => {
        throw new Error('down')
      },
    })
    expect(() => logger.info('x')).not.toThrow()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
})
