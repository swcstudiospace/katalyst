import { v } from '@swcstudio/validation'

/**
 * The PersonForm schemas, built on the framework validation surface
 * (@swcstudio/validation, SPE-47621). Field schemas are Standard
 * Schema v1, so TanStack Form validates through `~standard` with no
 * adapter; `personSchema` is the same shape the cross-runtime
 * contract suite pins in the validation package.
 */
export const nameSchema = v.pipe(v.string(), v.minLength(1, 'Name is required'))
export const emailSchema = v.pipe(v.string(), v.email('Enter a valid email address'))
export const ageSchema = v.pipe(v.number(), v.minValue(18, 'Must be at least 18'))

export const personSchema = v.object({
  name: nameSchema,
  email: emailSchema,
  age: ageSchema,
})
