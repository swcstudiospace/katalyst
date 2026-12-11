import { v } from '@swcstudio/validation'

/** The reference app's input contracts, on the framework validation surface. */
export const signInSchema = v.object({
  email: v.pipe(v.string(), v.email('Enter a valid email address')),
  password: v.pipe(v.string(), v.minLength(8)),
})

export const noteSchema = v.object({
  body: v.pipe(v.string(), v.minLength(1, 'A note needs text'), v.maxLength(500)),
})
