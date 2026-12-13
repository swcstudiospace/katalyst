import { describe, expect, it } from '@rstest/core'
import handler from '../api/subscribe'

/**
 * Handler-level tests for POST /api/subscribe (PR #32, F-10):
 * the form tests stub fetch, so the endpoint's own branches —
 * 405 / 415 / 403 / 413 / 422 / 202 and its log-on-success-only
 * rule — are proven here against mock req/res objects shaped
 * like the Vercel runtime's.
 */

interface MockResponse {
  code: number
  payload: unknown
  headers: Record<string, string>
  status: (code: number) => MockResponse
  json: (body: unknown) => void
  setHeader: (name: string, value: string) => void
}

function mockRes(): MockResponse {
  const res: MockResponse = {
    code: 0,
    payload: undefined,
    headers: {},
    status(code: number) {
      res.code = code
      return res
    },
    json(body: unknown) {
      res.payload = body
    },
    setHeader(name: string, value: string) {
      res.headers[name] = value
    },
  }
  return res
}

const JSON_HEADERS = { 'content-type': 'application/json' }

async function call(
  req: { method?: string; headers?: Record<string, string>; body?: unknown },
  res: MockResponse,
): Promise<Array<string>> {
  const logged: Array<string> = []
  const original = console.info
  console.info = (...args: Array<unknown>) => {
    logged.push(args.map(String).join(' '))
  }
  try {
    await handler(req, res)
  } finally {
    console.info = original
  }
  return logged
}

describe('POST /api/subscribe handler', () => {
  it('rejects non-POST methods with 405 and an allow header', async () => {
    const res = mockRes()
    await call({ method: 'GET', headers: JSON_HEADERS }, res)
    expect(res.code).toBe(405)
    expect(res.headers.allow).toBe('POST')
  })

  it('requires a JSON content type (missing or otherwise → 415)', async () => {
    const missing = mockRes()
    await call({ method: 'POST', headers: {}, body: { email: 'a@b.co' } }, missing)
    expect(missing.code).toBe(415)
    const wrong = mockRes()
    await call(
      { method: 'POST', headers: { 'content-type': 'text/plain' }, body: { email: 'a@b.co' } },
      wrong,
    )
    expect(wrong.code).toBe(415)
  })

  it('rejects a cross-origin browser post (403)', async () => {
    const res = mockRes()
    await call(
      {
        method: 'POST',
        headers: { ...JSON_HEADERS, origin: 'https://evil.example', host: 'katalyst.example' },
        body: { email: 'a@b.co' },
      },
      res,
    )
    expect(res.code).toBe(403)
  })

  it('rejects an oversized body before validation (413)', async () => {
    const res = mockRes()
    const logged = await call(
      {
        method: 'POST',
        headers: JSON_HEADERS,
        body: { email: `${'a'.repeat(2_000)}@b.co` },
      },
      res,
    )
    expect(res.code).toBe(413)
    expect(logged).toEqual([])
  })

  it('answers 422 with issue paths and never the submitted value', async () => {
    const res = mockRes()
    const logged = await call(
      { method: 'POST', headers: JSON_HEADERS, body: { email: 'not-an-email' } },
      res,
    )
    expect(res.code).toBe(422)
    const payload = res.payload as {
      error: string
      issues: Array<{ path: string; message: string }>
    }
    expect(payload.error).toBe('validation_failed')
    expect(payload.issues[0]?.path).toBe('email')
    expect(JSON.stringify(payload)).not.toContain('not-an-email')
    expect(logged).toEqual([])
  })

  it('records a valid signup: 202 and exactly one structured log line', async () => {
    const res = mockRes()
    const logged = await call(
      {
        method: 'POST',
        headers: { ...JSON_HEADERS, origin: 'https://katalyst.example', host: 'katalyst.example' },
        body: { email: 'reader@example.com' },
      },
      res,
    )
    expect(res.code).toBe(202)
    expect(res.payload).toEqual({ status: 'recorded' })
    expect(logged).toHaveLength(1)
    expect(JSON.parse(logged[0] as string)).toEqual({
      event: 'marketing.subscribe',
      email: 'reader@example.com',
    })
  })
})
