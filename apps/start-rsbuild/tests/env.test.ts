import { describe, expect, it } from '@rstest/core'
import { EnvConfigError } from '@swcstudio/validation/env'
import { loadServerEnvSync } from '../env'

// Env-contract tests (findings 17, 18, 24, 27): the synchronous
// loader security.ts consumes must reject malformed values with
// EnvConfigError naming the key, and production must fail closed
// without CSRF_SECRET.
describe('server env contract', () => {
  it('rejects PORT 0 and PORT above 65535 (finding 27)', () => {
    expect(() => loadServerEnvSync({ PORT: '0' })).toThrow(EnvConfigError)
    expect(() => loadServerEnvSync({ PORT: '65536' })).toThrow(EnvConfigError)
    expect(() => loadServerEnvSync({ PORT: 'not-a-port' })).toThrow(EnvConfigError)
    expect(loadServerEnvSync({ PORT: '8080' }).PORT).toBe('8080')
    expect(loadServerEnvSync({}).PORT).toBe('3210')
  })

  it('rejects malformed RATE_LIMIT_PER_MINUTE instead of coercing a default', () => {
    expect(() => loadServerEnvSync({ RATE_LIMIT_PER_MINUTE: 'abc' })).toThrow(EnvConfigError)
    expect(() => loadServerEnvSync({ RATE_LIMIT_PER_MINUTE: '0' })).toThrow(EnvConfigError)
    expect(loadServerEnvSync({ RATE_LIMIT_PER_MINUTE: '45' }).RATE_LIMIT_PER_MINUTE).toBe('45')
  })

  it('rejects malformed TRUSTED_PROXY_HOPS', () => {
    expect(() => loadServerEnvSync({ TRUSTED_PROXY_HOPS: '-1' })).toThrow(EnvConfigError)
    expect(loadServerEnvSync({ TRUSTED_PROXY_HOPS: '2' }).TRUSTED_PROXY_HOPS).toBe('2')
  })

  it('fails closed in production without CSRF_SECRET, naming the key (finding 18)', () => {
    try {
      loadServerEnvSync({ NODE_ENV: 'production' })
      expect.unreachable('production without CSRF_SECRET must throw')
    } catch (error) {
      expect(error).toBeInstanceOf(EnvConfigError)
      const issues = (error as EnvConfigError).issues
      expect(issues.some((issue) => issue.path === 'CSRF_SECRET')).toBe(true)
    }
    expect(
      loadServerEnvSync({ NODE_ENV: 'production', CSRF_SECRET: 's'.repeat(32) }).NODE_ENV,
    ).toBe('production')
    // Development keeps the per-boot random posture.
    expect(loadServerEnvSync({ NODE_ENV: 'development' }).CSRF_SECRET).toBeUndefined()
  })
})
