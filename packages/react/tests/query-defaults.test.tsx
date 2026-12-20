import { describe, expect, it } from '@rstest/core'
import { createKatalystQueryClient, shouldRetryKernelQuery } from '../src/index'

// SOTA v0.6 R-06: deterministic kernel errors must not be retried.

describe('kernel query retry policy (R-06)', () => {
  it('retries QueueFull once and never retries deterministic kernel errors', () => {
    const coded = (code: string) => Object.assign(new Error(code), { code })
    expect(shouldRetryKernelQuery(0, coded('QueueFull'))).toBe(true)
    expect(shouldRetryKernelQuery(1, coded('QueueFull'))).toBe(false)
    for (const code of ['InvalidParams', 'TypeMismatch', 'Panicked', 'UnknownKernel']) {
      expect(shouldRetryKernelQuery(0, coded(code))).toBe(false)
    }
    expect(shouldRetryKernelQuery(0, new Error('plain'))).toBe(false)
    expect(shouldRetryKernelQuery(0, null)).toBe(false)
  })

  it('is the retry policy of the framework QueryClient', () => {
    expect(createKatalystQueryClient().getDefaultOptions().queries?.retry).toBe(
      shouldRetryKernelQuery,
    )
  })
})
