import { describe, expect, it, rs } from '@rstest/core'
import { render } from '@testing-library/react'

// SOTA v0.6 UI-04: TextGenerate must run `wordsRise`'s teardown and re-run it
// for new text. The motion lib is replaced by a recorder; the component's
// effect wiring is what is under test.
const events: Array<string> = []
rs.mock('../src/lib/anime', () => ({
  wordsRise: (el: Element) => {
    const text = el.textContent ?? ''
    events.push(`start:${text}`)
    return () => {
      events.push(`stop:${text}`)
    }
  },
}))

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  configurable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
})

describe('TextGenerate (UI-04)', () => {
  it('tears the animation down on unmount and restarts it when the text changes', async () => {
    const { TextGenerate } = await import('../src/aceternity/text-generate/index')
    const { rerender, unmount } = render(<TextGenerate text="alpha beta" />)
    expect(events).toEqual(['start:alpha beta'])

    rerender(<TextGenerate text="gamma delta" />)
    expect(events).toEqual(['start:alpha beta', 'stop:alpha beta', 'start:gamma delta'])

    unmount()
    expect(events.at(-1)).toBe('stop:gamma delta')
  })
})
