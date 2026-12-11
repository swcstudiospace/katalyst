import { v } from '../src/index.ts'

/**
 * The cross-runtime contract cases (SPE-47621). This module is the one
 * canonical definition: the Rstest suite (Node) and the Deno contract
 * script (deno/contract.ts) both run exactly these cases through the
 * framework surface and must agree on verdicts and issue paths. The
 * client leg is the same schema shape exercised through TanStack Form
 * in apps/example (tests/form.test.tsx).
 */
export const personSchema = v.object({
  name: v.pipe(v.string(), v.minLength(1, 'Name is required')),
  email: v.pipe(v.string(), v.email('Enter a valid email address')),
  age: v.pipe(v.number(), v.minValue(18, 'Must be at least 18')),
})

export interface ContractCase {
  name: string
  input: unknown
  success: boolean
  /** Expected issue paths, in order, when success is false. */
  paths: Array<string>
}

export const contractCases: Array<ContractCase> = [
  {
    name: 'accepts a valid person',
    input: { name: 'Ada Lovelace', email: 'ada@example.com', age: 36 },
    success: true,
    paths: [],
  },
  {
    name: 'accepts the age boundary (18)',
    input: { name: 'Bo', email: 'bo@example.com', age: 18 },
    success: true,
    paths: [],
  },
  {
    name: 'rejects every field, paths in schema order',
    input: { name: '', email: 'not-an-email', age: 12 },
    success: false,
    paths: ['name', 'email', 'age'],
  },
  {
    name: 'rejects a missing object body field by field',
    input: {},
    success: false,
    paths: ['name', 'email', 'age'],
  },
  {
    name: 'rejects only the under-age field',
    input: { name: 'Cy', email: 'cy@example.com', age: 17 },
    success: false,
    paths: ['age'],
  },
  {
    name: 'rejects a wrong-typed name',
    input: { name: 42, email: 'di@example.com', age: 44 },
    success: false,
    paths: ['name'],
  },
  {
    name: 'rejects a non-object input at the root',
    input: 'a string is not a person',
    success: false,
    paths: [''],
  },
]
