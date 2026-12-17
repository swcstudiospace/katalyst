import { describe, expect, it } from '@rstest/core'
import { clampFinite, finiteOr } from '../src/finite'

describe('finiteOr', () => {
  it('passes finite values through untouched', () => {
    expect(finiteOr(0, 9)).toBe(0)
    expect(finiteOr(-3.5, 9)).toBe(-3.5)
    expect(finiteOr(1e308, 9)).toBe(1e308)
  })

  it('resolves NaN and both infinities to the fallback', () => {
    expect(finiteOr(Number.NaN, 9)).toBe(9)
    expect(finiteOr(Number.POSITIVE_INFINITY, 9)).toBe(9)
    expect(finiteOr(Number.NEGATIVE_INFINITY, -1)).toBe(-1)
  })

  it('keeps the last good value when the fallback is the previous sample', () => {
    let last = 0.25
    last = finiteOr(Number.NaN, last)
    expect(last).toBe(0.25)
    last = finiteOr(0.5, last)
    expect(last).toBe(0.5)
  })
})

describe('clampFinite', () => {
  it('clamps finite values into range', () => {
    expect(clampFinite(2, -1, 1, 0)).toBe(1)
    expect(clampFinite(-2, -1, 1, 0)).toBe(-1)
    expect(clampFinite(0.5, -1, 1, 0)).toBe(0.5)
  })

  it('resolves non-finite input to the fallback before clamping', () => {
    expect(clampFinite(Number.NaN, -1, 1, 0)).toBe(0)
    expect(clampFinite(Number.POSITIVE_INFINITY, 0, 1, 0.5)).toBe(0.5)
  })
})
