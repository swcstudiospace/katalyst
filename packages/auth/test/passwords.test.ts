import { describe, expect, it } from '@rstest/core'
import { hashPassword, verifyPassword } from '../src/index'

describe('password hashing', () => {
  it('round-trips and uses a fresh salt per hash', async () => {
    const a = await hashPassword('correct horse battery staple')
    const b = await hashPassword('correct horse battery staple')
    expect(a).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/)
    expect(a).not.toBe(b)
    expect(await verifyPassword('correct horse battery staple', a)).toBe(true)
    expect(await verifyPassword('correct horse battery staple', b)).toBe(true)
    expect(await verifyPassword('wrong password', a)).toBe(false)
  })

  it('treats malformed stored values as a wrong password, never a throw', async () => {
    expect(await verifyPassword('x', '')).toBe(false)
    expect(await verifyPassword('x', 'bcrypt$10$abcdef')).toBe(false)
    expect(await verifyPassword('x', 'scrypt$abc$8$1$c2FsdA$aGFzaA')).toBe(false)
    // Absurd cost parameters are refused before any derivation runs.
    expect(await verifyPassword('x', 'scrypt$1099511627776$8$1$c2FsdA$aGFzaA')).toBe(false)
    expect(await verifyPassword('x', 'scrypt$16384$8$1$$')).toBe(false)
  })
})
