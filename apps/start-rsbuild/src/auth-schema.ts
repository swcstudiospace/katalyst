import { type SchemaOutput, v } from '@swcstudio/validation'

/**
 * The sign-in input contract, declared on the framework validation
 * surface like every template input (see person-schema.ts) and
 * checked by the /api/sign-in route before the auth service runs.
 */
export const signInSchema = v.object({
  email: v.pipe(v.string(), v.email('Enter a valid email address')),
  password: v.pipe(v.string(), v.minLength(1, 'Password is required')),
})

export type SignInInput = SchemaOutput<typeof signInSchema>
