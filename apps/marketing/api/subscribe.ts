/**
 * POST /api/subscribe — the marketing site's launch-list endpoint
 * (SPE-47637), a Vercel serverless function in this app built on
 * the Phase 1 server pattern in miniature: method check first,
 * the body validated against the SAME Standard Schema the browser
 * form uses (`../src/lib/subscribeSchema`, via
 * `@swcstudio/validation`), structured JSON responses, and errors
 * that carry issue paths and messages only — never submitted
 * values (the observability package's planted-secret rule).
 *
 * A valid signup is recorded to the deployment's function log —
 * the launch list at this scale. There is deliberately no
 * database write here: `@swcstudio/db` is the framework's answer
 * inside an app that owns a database; this endpoint does not
 * pretend to be one.
 */

import { issuePath, validate } from '@swcstudio/validation'
import { subscribeSchema } from '../src/lib/subscribeSchema'

interface SubscribeRequest {
  method?: string
  body?: unknown
}

interface SubscribeResponse {
  status: (code: number) => SubscribeResponse
  json: (body: unknown) => void
  setHeader: (name: string, value: string) => void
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
