import { describe, expect, it } from '@rstest/core'
import { issuePath, validate } from '@swcstudio/validation'
import { personSchema } from '../src/person-schema'

// Template surface tests (SPE-47622). The behavioural proof — SSR,
// the validated server function and the API route over real HTTP
// under Node AND Deno — is recorded in
// .planning/research/SERVER-TEMPLATE-PROOF.md; server functions
// cannot be invoked bare in-process (see tests/app.test.ts). What
// is asserted here: the template's shared input contract validates
// with the same outcomes the cross-runtime contract pins, and the
// template modules load.
describe('server template surface', () => {
  it('the shared person contract accepts and rejects like the framework contract', async () => {
    const accepted = await validate(personSchema, {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      age: 36,
    })
    expect(accepted.success).toBe(true)

    const rejected = await validate(personSchema, { name: '', email: 'not-an-email', age: 12 })
    expect(rejected.success).toBe(false)
    if (!rejected.success) {
      expect(rejected.issues.map(issuePath)).toEqual(['name', 'email', 'age'])
    }
  })

  it('constructs the validated server function, middleware and start instance', async () => {
    const { submitPerson } = await import('../src/server-fns')
    expect(typeof submitPerson).toBe('function')
    const { requestContextMiddleware } = await import('../src/middleware')
    expect(requestContextMiddleware).toBeTruthy()
    const { startInstance } = await import('../src/start')
    expect(startInstance).toBeTruthy()
  })
})
