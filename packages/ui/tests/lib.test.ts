import { describe, expect, it } from '@rstest/core'
import {
  createKatalystScope,
  flipMorph,
  follow,
  reveal,
  ticking,
  wordsRise,
} from '../src/lib/anime.js'

// jsdom lacks matchMedia; lib helpers branch on it.
function installMatchMedia(): void {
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
}

installMatchMedia()

describe('ui lib smoke', () => {
  it('reveal does not throw on a detached node', () => {
    const el = document.createElement('div')
    expect(() => reveal(el)).not.toThrow()
  })

  it('wordsRise does not throw on a detached node', () => {
    const el = document.createElement('div')
    el.textContent = 'hello world'
    expect(() => wordsRise(el)).not.toThrow()
  })

  it('flipMorph does not throw across two calls', () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    try {
      expect(() => {
        flipMorph(el)
        flipMorph(el)
      }).not.toThrow()
    } finally {
      el.remove()
    }
  })

  it('follow does not throw on a detached node', () => {
    const plain = document.createElement('div')
    const tuned = document.createElement('div')
    expect(() => {
      follow(plain)
      follow(tuned, { strength: 0.5 })
    }).not.toThrow()
  })

  it('ticking pause/resume are callable', () => {
    const clock = ticking(() => {})
    expect(() => {
      clock.pause()
      clock.resume()
      clock.pause()
    }).not.toThrow()
  })

  it('createKatalystScope on a detached element does not throw; revert/refresh callable', () => {
    const el = document.createElement('div')
    let scope: { revert(): void; refresh(): void } | undefined
    expect(() => {
      scope = createKatalystScope(el)
    }).not.toThrow()
    expect(() => {
      scope?.refresh()
      scope?.revert()
    }).not.toThrow()
  })
})
