/**
 * POST /api/subscribe — the marketing site's launch-list endpoint
 * (SPE-47637), a Vercel serverless function in this app built on
 * the Phase 1 server pattern in miniature: method check first,
 * then content-type, body-size and same-origin checks, then the
 * body validated against the SAME Standard Schema the browser
 * form uses (`../src/lib/subscribeSchema.js`, via
 * `@swcstudio/validation`). Responses are structured JSON, and
 * errors carry issue paths and messages only — never submitted
 * values (the observability package's planted-secret rule).
 *
 * The record: a valid signup writes ONE structured log line
 * carrying the address — that line is the launch list. This is
 * deliberate and disclosed on the form itself: the address is
 * recorded only on the success path, only for the stated purpose
 * (one launch email, given by the act of signing up), access is
 * limited to the deployment account's log view, and retention is
 * the platform's function-log retention. There is deliberately
 * no database write here: `@swcstudio/db` is the framework's
 * answer inside an app that owns a database; this endpoint does
 * not pretend to be one.
 *
 * Rate limiting is a platform concern: a per-instance in-memory
 * limiter in a stateless function would be theatre — it resets
 * on every cold start and is bypassed by fan-out — so it is not
 * faked here. The deploy runbook (docs/hosting.md) carries
 * the concrete step: enable a Vercel WAF rate-limit rule for
 * /api/subscribe on the project after deploy. Until that rule is
 * on, the checks above (method, content-type required, size,
 * same-origin when an Origin is sent, schema) bound what an
 * abusive request can make this function do or log: at most one
 * small validated line per accepted signup.
 */

import { issuePath, validate } from '@swcstudio/validation'
import { subscribeSchema } from '../src/lib/subscribeSchema.js'

interface SubscribeRequest {
  method?: string
  headers?: Record<string, string | string[] | undefined>
  body?: unknown
}

interface SubscribeResponse {
  status: (code: number) => SubscribeResponse
  json: (body: unknown) => void
  setHeader: (name: string, value: string) => void
}

/** Bodies are a single short email field; 1 KiB is generous. */
const MAX_BODY_BYTES = 1024

function header(req: SubscribeRequest, name: string): string | undefined {
  const value = req.headers?.[name]
  return Array.isArray(value) ? value[0] : value
}

export default async function handler(
  req: SubscribeRequest,
  res: SubscribeResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST')
    res.status(405).json({ error: 'method_not_allowed' })
    return
  }
  const contentType = header(req, 'content-type')
  if (contentType === undefined || !contentType.includes('application/json')) {
    // Required, not just checked when present (PR #32, F-11): the
    // endpoint's only client is the JSON form, so a missing or
    // non-JSON content type is not a legitimate request shape.
    res.status(415).json({ error: 'unsupported_media_type' })
    return
  }
  const origin = header(req, 'origin')
  const host = header(req, 'host')
  if (origin !== undefined && host !== undefined) {
    let originHost: string | null = null
    try {
      originHost = new URL(origin).host
    } catch {
      originHost = null
    }
    if (originHost !== host) {
      res.status(403).json({ error: 'cross_origin_rejected' })
      return
    }
  }
  // Byte length, not string length: multi-byte characters must
  // not smuggle an oversized body under the cap (F-15).
  if (new TextEncoder().encode(JSON.stringify(req.body ?? null)).length > MAX_BODY_BYTES) {
    res.status(413).json({ error: 'body_too_large' })
    return
  }
  const result = await validate(subscribeSchema, req.body)
  if (!result.success) {
    res.status(422).json({
      error: 'validation_failed',
      issues: result.issues.map((issue) => ({
        path: issuePath(issue),
        message: issue.message,
      })),
    })
    return
  }
  console.info(JSON.stringify({ event: 'marketing.subscribe', email: result.data.email }))
  res.status(202).json({ status: 'recorded' })
}
