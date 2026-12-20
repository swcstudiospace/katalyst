/**
 * The typed error taxonomy shared by every backend (SPE-46116).
 *
 * It mirrors the Rust side one-for-one: the pool's `PoolError`
 * variants and the registry's `KernelError` variants, with the same
 * names the napi binding uses as message prefixes (`QueueFull:`,
 * `UnknownKernel:`, …). Every backend — native, worker, fallback —
 * rejects with these classes, so callers branch on `code` /
 * `instanceof`, never on message text.
 */

export type KatalystErrorCode =
  | 'QueueFull'
  | 'Closed'
  | 'UnknownKernel'
  | 'InvalidParams'
  | 'InvalidInput'
  | 'TypeMismatch'
  | 'Cancelled'
  | 'Panicked'
  | 'Kernel'
  | 'PoolAlreadyDefined'
  | 'PoolNotFound'
  | 'BackendUnavailable'
  | 'WorkerFailed'

export class KatalystError extends Error {
  readonly code: KatalystErrorCode

  constructor(code: KatalystErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = new.target.name
    this.code = code
  }
}

/** The bounded queue is full; the job was not accepted. Never a silent drop. */
export class QueueFullError extends KatalystError {
  constructor(message = 'pool queue is full') {
    super('QueueFull', message)
  }
}

/** The pool is shut down. */
export class ClosedError extends KatalystError {
  constructor(message = 'pool is closed') {
    super('Closed', message)
  }
}

/**
 * The caller asked for a backend this environment does not have
 * (e.g. `{ backend: 'pool' }` with no pool backend) — rejected
 * rather than silently routed to the fallback (SOTA-V06 M-01).
 */
export class BackendUnavailableError extends KatalystError {
  constructor(message = 'requested backend is unavailable', options?: ErrorOptions) {
    super('BackendUnavailable', message, options)
  }
}

/** A pool worker endpoint failed; the job rejects instead of hanging (SOTA-V06 M-03). */
export class WorkerError extends KatalystError {
  constructor(message = 'worker endpoint failed') {
    super('WorkerFailed', message)
  }
}

/** The kernel id/version is not in the registry — never a silent fallback. */
export class UnknownKernelError extends KatalystError {
  constructor(id: string, version: number) {
    super('UnknownKernel', `unknown kernel: ${id} (version ${version})`)
  }
}

/** The kernel's typed parameter shape was violated. */
export class InvalidParamsError extends KatalystError {
  constructor(kernel: string, message: string) {
    super('InvalidParams', `kernel ${kernel}: invalid parameters: ${message}`)
  }
}

/** The input itself is invalid for this kernel (e.g. min/max of an empty array). */
export class InvalidInputError extends KatalystError {
  constructor(kernel: string, message: string) {
    super('InvalidInput', `kernel ${kernel}: invalid input: ${message}`)
  }
}

/** The payload element type is not one the kernel accepts. */
export class TypeMismatchError extends KatalystError {
  constructor(kernel: string, expected: string, actual: string) {
    super('TypeMismatch', `kernel ${kernel}: expected input of type ${expected}, got ${actual}`)
  }
}

/** The job was cancelled before or during execution. */
export class CancelledError extends KatalystError {
  constructor(message = 'job cancelled') {
    super('Cancelled', message)
  }
}

/** The kernel panicked; the pool survived and keeps serving. */
export class PanickedError extends KatalystError {
  constructor(message: string) {
    super('Panicked', message)
  }
}

/**
 * A named pool with this name is already defined (SPE-46324).
 * The named-pool registry is define-once: two definitions under
 * one name can never silently diverge.
 */
export class PoolAlreadyDefinedError extends KatalystError {
  constructor(name: string) {
    super('PoolAlreadyDefined', `pool already defined: ${name}`)
  }
}

/** No pool is defined under this name (SPE-46324). */
export class PoolNotFoundError extends KatalystError {
  constructor(name: string) {
    super('PoolNotFound', `pool not found: ${name}`)
  }
}

const ERROR_CLASSES: Record<string, (message: string) => KatalystError> = {
  QueueFull: (m) => new QueueFullError(m),
  Closed: (m) => new ClosedError(m),
  Cancelled: (m) => new CancelledError(m),
  Panicked: (m) => new PanickedError(m),
}

/**
 * Build a typed error from a wire code + message (the worker
 * protocol and the WASM binding transport errors this way).
 * `UnknownKernel` / `InvalidParams` / `InvalidInput` /
 * `TypeMismatch` carry their full Rust-shaped message, so they are
 * reconstructed as base `KatalystError`s with the right code when
 * their structured fields are not available — except
 * `UnknownKernel`, whose message is parsed back into id/version
 * when it has the registry's shape.
 */
export function errorFromCode(code: string, message: string): KatalystError {
  const factory = ERROR_CLASSES[code]
  if (factory) {
    return factory(message)
  }
  if (code === 'UnknownKernel') {
    const match = /^unknown kernel: (.+) \(version (\d+)\)$/.exec(message)
    if (match) {
      return new UnknownKernelError(match[1] as string, Number(match[2]))
    }
  }
  if (
    code === 'UnknownKernel' ||
    code === 'InvalidParams' ||
    code === 'InvalidInput' ||
    code === 'TypeMismatch' ||
    code === 'Kernel'
  ) {
    return new KatalystError(code, message)
  }
  return new KatalystError('Kernel', message)
}

const KNOWN_PREFIXES: ReadonlySet<string> = new Set([
  'QueueFull',
  'Closed',
  'UnknownKernel',
  'InvalidParams',
  'InvalidInput',
  'TypeMismatch',
  'Cancelled',
  'Panicked',
  'Kernel',
])

const PREFIX_PATTERN = /^([A-Za-z]+):\s*([\s\S]*)$/

/**
 * Map an error thrown by the napi binding (whose rejections carry a
 * typed message prefix — `QueueFull: …`, `Panicked: …`) onto the
 * typed taxonomy. Non-Katalyst errors pass through unchanged.
 */
export function fromNativeError(err: unknown): unknown {
  if (err instanceof KatalystError) {
    return err
  }
  if (err instanceof Error) {
    const match = PREFIX_PATTERN.exec(err.message)
    if (match && KNOWN_PREFIXES.has(match[1] as string)) {
      return errorFromCode(match[1] as string, match[2] as string)
    }
  }
  return err
}
