import { type SchemaOutput, v } from '@swcstudio/validation'

/**
 * The template's example input contract, declared once on the
 * framework validation surface (@swcstudio/validation) and consumed
 * by the server function's inputValidator — the same schema shape
 * the example app's form validates client-side, so client and
 * server agree by construction.
 */
export const personSchema = v.object({
  name: v.pipe(v.string(), v.minLength(1, 'Name is required')),
  email: v.pipe(v.string(), v.email('Enter a valid email address')),
  age: v.pipe(v.number(), v.minValue(18, 'Must be at least 18')),
})

export type Person = SchemaOutput<typeof personSchema>
