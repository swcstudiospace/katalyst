import { describe, expect, it } from '@rstest/core'
import { render, screen } from '@testing-library/react'
import CommunityPage from '../src/pages/CommunityPage'
import DocsPage from '../src/pages/DocsPage'
import FeatureAreaPage from '../src/pages/FeatureAreaPage'
import FeaturesPage from '../src/pages/FeaturesPage'
import HomePage from '../src/pages/HomePage'
import ShowcasePage from '../src/pages/ShowcasePage'

/**
 * Page composition smoke tests (SPE-47637): every route renders
 * exactly one h1 with its expected heading, and the home page
 * carries the install command + the scene stage. jsdom has no
 * WebGL and no Worker, so the scene must degrade to its honest
 * static fallback rather than crash the page — the same
 * discipline as apps/example's landing test. Browser APIs the UI
 * ports branch on are installed the way
 * apps/example/tests/showcase.test.tsx installs them.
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

describe('marketing pages', () => {
  it('home: one h1, install command, scene stage', () => {
    const { container } = render(<HomePage />)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(
      /Full-stack React, real multithreading/,
    )
    expect(container.textContent).toContain('npm create @swcstudio/katalyst')
    expect(container.querySelector('.showcase-scene')).not.toBeNull()
  })

  it('features: one h1, six area rows, and the full matrix still renders', () => {
    const { container } = render(<FeaturesPage />)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    // The area index: one hairline row per area (SPE-51274, G2).
    const rows = Array.from(container.querySelectorAll('.mkt-index-row')).map((a) =>
      a.getAttribute('href'),
    )
    expect(rows).toEqual([
      '/features/multithreading',
      '/features/full-stack',
      '/features/data-interface',
      '/features/scene-motion',
      '/features/server-deploy',
      '/features/validation-dx',
    ])
    // All 22 capability names/surfaces still render on the index.
    expect(container.textContent).toContain('Auth & sessions')
    expect(container.textContent).toContain('@swcstudio/db')
    expect(container.textContent).toContain('Reference app')
    expect(container.textContent).toContain('Multithreaded compute')
    expect(container.textContent).toContain('AI features')
  })

  it('feature area: one h1, numbered eyebrow, capability rows with proof badges', () => {
    const { container } = render(<FeatureAreaPage slug="full-stack" />)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(container.textContent).toContain('02 — Full-Stack Adapters')
    expect(container.textContent).toContain('Auth & sessions')
    expect(container.textContent).toContain('@swcstudio/auth')
    expect(container.textContent).toContain('Reference app')
    expect(container.querySelector('.mkt-badge')).not.toBeNull()
    expect(container.textContent).not.toContain('Proof:')
    // The worked example is the verbatim docs snippet, with provenance.
    expect(container.textContent).toContain('docs/full-stack.md')
  })

  it('showcase: one h1 and the bench figures render', () => {
    const { container } = render(<ShowcasePage />)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(container.textContent).toContain('20.74 ms')
    expect(container.textContent).toContain('4.88 ms')
    expect(container.textContent).toContain('ENGINE-BENCH')
  })

  it('docs: one h1 and the doc entries link to the source tree', () => {
    const { container } = render(<DocsPage />)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    const links = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'))
    expect(links).toContain(
      'https://github.com/swcstudiospace/katalyst/blob/main/docs/getting-started.md',
    )
    expect(links).toContain(
      'https://github.com/swcstudiospace/katalyst/blob/main/docs/full-stack.md',
    )
  })

  it('community: one h1 and the GitHub front door renders', () => {
    const { container } = render(<CommunityPage />)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(container.textContent).toContain('swcstudiospace/katalyst')
  })
})
