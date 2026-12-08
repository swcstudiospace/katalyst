import { afterEach } from '@rstest/core'
import { cleanup } from '@testing-library/react'

afterEach(() => {
  cleanup()
})

// jsdom ships no ResizeObserver. This mock reports each target's own
// bounding rect once on observe(), which is what layout-driven libraries
// (e.g. TanStack Virtual) need to compute an initial window.
class ResizeObserverMock {
  private readonly callback: ResizeObserverCallback

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
  }

  observe(target: Element): void {
    const entry = {
      target,
      contentRect: target.getBoundingClientRect(),
      borderBoxSize: [],
      contentBoxSize: [],
      devicePixelContentBoxSize: [],
    } as unknown as ResizeObserverEntry
    this.callback([entry], this as unknown as ResizeObserver)
  }

  unobserve(): void {}
  disconnect(): void {}
}

globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver
