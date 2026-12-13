import { describe, expect, it } from '@rstest/core'
import { render, screen } from '@testing-library/react'
import CommunityPage from '../src/pages/CommunityPage'
import DocsPage from '../src/pages/DocsPage'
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

  it('features: one h1 and the capability groups render', () => {
    const { container } = render(<FeaturesPage />)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(container.textContent).toContain('Auth & sessions')
    expect(container.textContent).toContain('@swcstudio/db')
    expect(container.textContent).toContain('Reference app')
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
      'https://github.com/swcstudiospace/katalyst/blob/main/apps/docs/docs/getting-started.md',
    )
    expect(links).toContain(
      'https://github.com/swcstudiospace/katalyst/blob/main/apps/docs/docs/full-stack.md',
    )
  })

  it('community: one h1 and the GitHub front door renders', () => {
    const { container } = render(<CommunityPage />)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(container.textContent).toContain('swcstudiospace/katalyst')
  })
})
