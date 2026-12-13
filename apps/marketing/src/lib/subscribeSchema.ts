/**
 * The launch-list signup schema (SPE-47637) — one Standard Schema
 * shared by the browser form and the `/api/subscribe` endpoint, so
 * the two can never drift. It is built on `@swcstudio/validation`
 * (the framework's Valibot-backed surface) and consumed through
 * the package's `validate` / `issuePath` helpers on both sides.
 */

import { v } from '@swcstudio/validation'

export const subscribeSchema = v.object({
  email: v.pipe(v.string(), v.trim(), v.maxLength(254), v.email('Enter a valid email address.')),
})

export interface SubscribeInput {
  email: string
}
