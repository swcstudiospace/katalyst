import { describe, expect, it } from '@rstest/core'
import { issuePath, parse, ValidationError, validate } from '../src/index'
import { contractCases, personSchema } from './cases'

describe('cross-runtime contract (Node leg)', () => {
  for (const contractCase of contractCases) {
    it(contractCase.name, async () => {
      const result = await validate(personSchema, contractCase.input)
      expect(result.success).toBe(contractCase.success)
      if (!result.success) {
        expect(result.issues.map(issuePath)).toEqual(contractCase.paths)
      }
    })
  }

  it('parse returns the typed value on success', async () => {
    const data = await parse(personSchema, {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      age: 36,
    })
    expect(data).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com', age: 36 })
  })

  it('parse throws a ValidationError carrying the issues on failure', async () => {
    const error = await parse(personSchema, { name: '', email: 'x', age: 3 }).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(ValidationError)
    expect((error as ValidationError).issues.map(issuePath)).toEqual(['name', 'email', 'age'])
    expect((error as ValidationError).message).toContain('Name is required')
  })
})
