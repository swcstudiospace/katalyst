/**
 * A user-facing CLI failure: bad input, an unusable target, an
 * unsafe path. Printed as a single clear line; the process exits
 * with `exitCode` (2 for usage errors, mirroring CLI convention).
 */
export class CliError extends Error {
  readonly exitCode = 2

  constructor(message: string) {
    super(message)
    this.name = 'CliError'
  }
}

/**
 * A failure while executing an otherwise valid scaffold (template
 * copy, install, git). Exit code 1: the request was well-formed,
 * the environment said no.
 */
export class ScaffoldError extends Error {
  readonly exitCode = 1

  constructor(message: string) {
    super(message)
    this.name = 'ScaffoldError'
  }
}
