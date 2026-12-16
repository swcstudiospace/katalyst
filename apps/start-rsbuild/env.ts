import { createObservability } from '@swcstudio/observability'
import { v } from '@swcstudio/validation'
import { defineEnv } from '@swcstudio/validation/env'

const { logger } = createObservability()

/**
 * The server template's environment contract (host process side).
 * Declared on the framework validation surface; `loadServerEnv`
 * runs it before the server binds a port, so a malformed env fails
 * the boot with named keys — never mid-request. Apps extend this
 * schema with their own required keys.
 */
export const serverEnvSchema = v.object({
  NODE_ENV: v.optional(v.string(), 'development'),
  PORT: v.optional(v.pipe(v.string(), v.regex(/^\d+$/, 'PORT must be a port number')), '3210'),
  // Request security (v0.5.0). CSRF_SECRET signs the double-submit
  // tokens; unset means a per-boot random secret (development
  // posture — tokens die with the process). Set it in production.
  // Non-empty when set: an empty CSRF_SECRET= would otherwise pass
  // schema and crash boot inside createCsrfProtection instead of
  // failing here with a named env error.
  CSRF_SECRET: v.optional(
    v.pipe(v.string(), v.minLength(16, 'CSRF_SECRET must be at least 16 characters when set')),
  ),
  RATE_LIMIT_PER_MINUTE: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d*[1-9]\d*$/, 'RATE_LIMIT_PER_MINUTE must be a positive integer'),
    ),
    '120',
  ),
  // Trusted proxies appending X-Forwarded-For. 0 (default) ignores the header.
  TRUSTED_PROXY_HOPS: v.optional(
    v.pipe(v.string(), v.regex(/^\d+$/, 'TRUSTED_PROXY_HOPS must be a non-negative integer')),
    '0',
  ),
})

export async function loadServerEnv() {
  const env = await defineEnv(serverEnvSchema)
  logger.info('server env validated', { nodeEnv: env.NODE_ENV, port: env.PORT })
  return env
}
