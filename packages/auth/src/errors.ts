/** Base error for the auth package. Lives in its own module so adapters can extend it without a cycle through the barrel. */
export class AuthError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'AuthError'
    this.code = code
  }
}
