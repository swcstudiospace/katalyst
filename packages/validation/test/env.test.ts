import { describe, expect, it } from '@rstest/core'
import { defineEnv, EnvConfigError } from '../src/env'
import { v } from '../src/index'

const envSchema = v.object({
  NODE_ENV: v.optional(v.pipe(v.string(), v.minLength(1)), 'development'),
  PORT: v.pipe(
    v.string(),
    v.transform((value) => Number(value)),
    v.number('PORT must be a number'),
    v.minValue(1, 'PORT out of range'),
  ),
  DATABASE_URL: v.pipe(v.string(), v.minLength(1, 'DATABASE_URL is required')),
})

describe('defineEnv', () => {
  it('parses a valid env, applies defaults and transforms, and freezes the result', async () => {
    const env = await defineEnv(envSchema, {
      source: { PORT: '3210', DATABASE_URL: 'sqlite://local.db', UNRELATED: 'ignored' },
    })
    expect(env).toEqual({ NODE_ENV: 'development', PORT: 3210, DATABASE_URL: 'sqlite://local.db' })
    expect(Object.isFrozen(env)).toBe(true)
  })

  it('fails fast naming the missing keys', async () => {
    const error = await defineEnv(envSchema, { source: {} }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(EnvConfigError)
    const paths = (error as EnvConfigError).issues.map((issue) => issue.path)
    expect(paths).toContain('PORT')
    expect(paths).toContain('DATABASE_URL')
    expect((error as EnvConfigError).message).toContain('DATABASE_URL')
  })

  it('never echoes a received value into the error (planted secret)', async () => {
    const secret = 'sk-live-planted-secret-value'
    const guarded = v.object({
      API_TOKEN: v.pipe(
        v.string(),
        v.check((value) => value.startsWith('prod_'), 'API_TOKEN must start with prod_'),
      ),
    })
    const error = await defineEnv(guarded, { source: { API_TOKEN: secret } }).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(EnvConfigError)
    const rendered = `${(error as EnvConfigError).message}\n${JSON.stringify((error as EnvConfigError).issues)}`
    expect(rendered).not.toContain(secret)
    expect(rendered).toContain('API_TOKEN')
  })
})
