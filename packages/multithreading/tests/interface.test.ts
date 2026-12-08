import { describe, expect, it } from '@rstest/core'
import {
  assertPayloadType,
  CancelledError,
  ClosedError,
  decideRoute,
  errorFromCode,
  fromNativeError,
  InvalidParamsError,
  KERNELS,
  lookupKernel,
  PanickedError,
  paramsFor,
  QueueFullError,
  TypeMismatchError,
  UnknownKernelError,
} from '../src/index'

describe('error taxonomy (mirrors the Rust PoolError/KernelError names)', () => {
  it('classes carry their codes', () => {
    expect(new QueueFullError().code).toBe('QueueFull')
    expect(new ClosedError().code).toBe('Closed')
    expect(new CancelledError().code).toBe('Cancelled')
    expect(new PanickedError('x').code).toBe('Panicked')
    expect(new UnknownKernelError('map.nope', 1).code).toBe('UnknownKernel')
    expect(new UnknownKernelError('map.nope', 1).message).toBe(
      'unknown kernel: map.nope (version 1)',
    )
    expect(
      new InvalidParamsError('map.scale', 'expected exactly one numeric parameter').message,
    ).toBe('kernel map.scale: invalid parameters: expected exactly one numeric parameter')
    expect(new TypeMismatchError('reduce.sum', 'f64', 'i32').message).toBe(
      'kernel reduce.sum: expected input of type f64, got i32',
    )
  })

  it('fromNativeError parses the napi typed prefixes', () => {
    const qf = fromNativeError(new Error('QueueFull: pool queue is full'))
    expect(qf).toBeInstanceOf(QueueFullError)
    const uk = fromNativeError(new Error('UnknownKernel: unknown kernel: map.nope (version 1)'))
    expect(uk).toBeInstanceOf(UnknownKernelError)
    const pk = fromNativeError(new Error('Panicked: kernel panicked: boom'))
    expect(pk).toBeInstanceOf(PanickedError)
    expect((pk as Error).message).toBe('kernel panicked: boom')
    const other = new Error('something else entirely')
    expect(fromNativeError(other)).toBe(other)
  })

  it('errorFromCode round-trips the wire codes', () => {
    expect(errorFromCode('Cancelled', 'job cancelled')).toBeInstanceOf(CancelledError)
    expect(errorFromCode('Closed', 'pool is closed')).toBeInstanceOf(ClosedError)
    const uk = errorFromCode('UnknownKernel', 'unknown kernel: sort.asc (version 99)')
    expect(uk).toBeInstanceOf(UnknownKernelError)
    const ip = errorFromCode('InvalidParams', 'kernel map.scale: invalid parameters: x')
    expect(ip.code).toBe('InvalidParams')
  })
})

describe('kernel registry mirror', () => {
  it('lists the 13 built-ins at version 1', () => {
    expect(KERNELS).toHaveLength(13)
    expect(KERNELS.every((k) => k.version === 1)).toBe(true)
    expect(lookupKernel('sort.asc').kind).toBe('sort')
    expect(lookupKernel('debug.panic').kind).toBe('debug')
  })

  it('unknown id or version is a typed error, never a fallback', () => {
    expect(() => lookupKernel('map.nope')).toThrow(UnknownKernelError)
    expect(() => lookupKernel('map.square', 99)).toThrow(UnknownKernelError)
  })

  it('paramsFor enforces the typed parameter shapes', () => {
    expect(paramsFor(lookupKernel('map.square'), undefined)).toEqual([])
    expect(paramsFor(lookupKernel('map.scale'), [2])).toEqual([2])
    expect(paramsFor(lookupKernel('map.clamp'), [0, 1])).toEqual([0, 1])
    expect(() => paramsFor(lookupKernel('map.scale'), undefined)).toThrow(InvalidParamsError)
    expect(() => paramsFor(lookupKernel('map.square'), [1])).toThrow(InvalidParamsError)
    expect(() => paramsFor(lookupKernel('map.clamp'), [1])).toThrow(InvalidParamsError)
  })

  it('assertPayloadType rejects non-typed-arrays', () => {
    expect(() => assertPayloadType(lookupKernel('map.square'), [1, 2, 3])).toThrow(
      TypeMismatchError,
    )
    expect(() => assertPayloadType(lookupKernel('map.square'), new Float64Array(2))).not.toThrow()
  })
})

describe('routing table (Phase 4 bench evidence)', () => {
  const sort = lookupKernel('sort.asc')
  const square = lookupKernel('map.square')
  const sum = lookupKernel('reduce.sum')
  const panic = lookupKernel('debug.panic')

  it('sort routes to the pool only from the measured 1M crossover', () => {
    expect(decideRoute(sort, 999_999, undefined, true)).toBe('fallback')
    expect(decideRoute(sort, 1_000_000, undefined, true)).toBe('pool')
    expect(decideRoute(sort, 100_000, undefined, true)).toBe('fallback')
  })

  it('light streaming kernels stay off the pool at every measured size', () => {
    expect(decideRoute(square, 1_000_000, undefined, true)).toBe('fallback')
    expect(decideRoute(sum, 5_000_000, undefined, true)).toBe('fallback')
    // Above the measured range the pool is opt-in (unblocked caller
    // thread), never the default.
    expect(decideRoute(square, 1_000_001, { preferPool: true }, true)).toBe('pool')
    expect(decideRoute(square, 1_000_000, { preferPool: true }, true)).toBe('fallback')
  })

  it('physics routes to the pool from the measured 10k-particle threshold', () => {
    const physics = lookupKernel('physics.integrate')
    // decideRoute sees state elements: 10,000 particles x 6.
    expect(decideRoute(physics, 59_999, undefined, true)).toBe('fallback')
    expect(decideRoute(physics, 60_000, undefined, true)).toBe('pool')
    expect(decideRoute(physics, 600_000, undefined, true)).toBe('pool')
    expect(decideRoute(physics, 600_000, undefined, false)).toBe('fallback')
  })

  it('debug.panic goes to the pool (its panic path is the point)', () => {
    expect(decideRoute(panic, 4, undefined, true)).toBe('pool')
    expect(decideRoute(panic, 4, undefined, false)).toBe('fallback')
  })

  it('explicit backend choices always win', () => {
    expect(decideRoute(sort, 10, { backend: 'pool' }, true)).toBe('pool')
    expect(decideRoute(sort, 10_000_000, { backend: 'fallback' }, true)).toBe('fallback')
    expect(decideRoute(sort, 10_000_000, undefined, false)).toBe('fallback')
  })
})
