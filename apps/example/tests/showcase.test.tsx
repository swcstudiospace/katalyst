import { describe, expect, it } from '@rstest/core'
import { render, screen } from '@testing-library/react'
import HomePage from '../src/pages/HomePage'

/**
 * SOTA-06 (WS5 audit): the Phase 3/4 landing composition itself —
 * hero, the composed @swcstudio/ui ports (Spotlight/Marquee/Bento)
 * and the showcase scene section — had no committed render test. This smoke
 * test pins the composition: static content readable, docs nav
 * labelled, Engine section present with its accessible name. jsdom
 * has no WebGL and no Worker, so the scene must degrade to its
 * honest static fallback rather than crash the page.
 *
 * jsdom also lacks matchMedia / IntersectionObserver, which the UI
 * ports and the Engine branch on — installed here the same way
 * packages/ui/tests/ports.test.tsx installs them.
 */
function installBrowserApis(): void {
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
  class NoopObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  Object.defineProperty(window, 'IntersectionObserver', {
    writable: true,
    configurable: true,
    value: NoopObserver,
  })
}

installBrowserApis()

describe('HomePage (showcase composition)', () => {
  it('renders hero, feature grid, docs nav and the scene section', async () => {
    render(<HomePage />)

    expect(screen.getByRole('img', { name: 'Katalyst logo' })).toBeTruthy()
    // SOTA-07: exactly one h1 per page — the wordmark is a <p>, the
    // title is the heading.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'The engine under the framework',
    )
    // Marquee repeats its items and the Bento grid reuses the same
    // titles — assert presence, not uniqueness.
    expect(screen.getAllByText('Multithreading + named pools').length).toBeGreaterThan(0)
    expect(screen.getByRole('navigation', { name: 'Documentation' })).toBeTruthy()

    const engine = screen.getByLabelText('Katalyst showcase scene')
    expect(engine).toBeTruthy()
    expect(
      await screen.findByText(/WebGL is unavailable here/, undefined, { timeout: 10000 }),
    ).toBeTruthy()
  }, 30000)
})
