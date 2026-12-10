import { describe, expect, it } from '@rstest/core'
import { render, screen } from '@testing-library/react'
import { InfiniteCards } from '../src/aceternity/infinite-cards/index'
import { Spotlight } from '../src/aceternity/spotlight/index'
import { Tabs } from '../src/aceternity/tabs/index'
import { TextGenerate } from '../src/aceternity/text-generate/index'
import { TracingBeam } from '../src/aceternity/tracing-beam/index'
import { Typewriter } from '../src/aceternity/typewriter/index'
import { Aurora } from '../src/magic/aurora/index'
import { Bento } from '../src/magic/bento/index'
import { BorderBeam } from '../src/magic/border-beam/index'
import { Marquee } from '../src/magic/marquee/index'
import { Meteors } from '../src/magic/meteors/index'
import { ShinyText } from '../src/magic/shiny-text/index'
import { Typing } from '../src/magic/typing/index'

// jsdom lacks matchMedia; lib/ports branch on it. One mutable flag covers
// both the matches=true and matches=false paths across this suite.
let reduceMotion = false

function installMatchMedia(): void {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reduceMotion : false,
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

function installObservers(): void {
  if (!('IntersectionObserver' in window)) {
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
  if (typeof window.requestAnimationFrame !== 'function') {
    let id = 0
    const timers = new Map<number, number>()
    window.requestAnimationFrame = ((cb: FrameRequestCallback): number => {
      id += 1
      const handle = id
      timers.set(
        handle,
        setTimeout(() => cb(performance.now()), 16),
      )
      return handle
    }) as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = (handle: number): void => {
      const timer = timers.get(handle)
      if (timer !== undefined) {
        clearTimeout(timer)
        timers.delete(handle)
      }
    }
  }
}

installMatchMedia()
installObservers()

describe('ui ports smoke', () => {
  it('marquee renders items and unmounts (reduced motion)', () => {
    reduceMotion = true
    const { unmount } = render(<Marquee items={['Alpha', 'Beta']} />)
    expect(screen.getAllByText('Alpha').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Beta').length).toBeGreaterThan(0)
    expect(() => unmount()).not.toThrow()
  })

  it('meteors renders streaks with foreground content and unmounts', () => {
    reduceMotion = false
    const { container, unmount } = render(
      <Meteors count={3}>
        <span>Meteor foreground</span>
      </Meteors>,
    )
    expect(screen.getByText('Meteor foreground')).toBeTruthy()
    expect(container.querySelectorAll('.magic-meteors__meteor').length).toBe(3)
    expect(() => unmount()).not.toThrow()
  })

  it('bento renders cards and unmounts', () => {
    reduceMotion = false
    const { unmount } = render(<Bento items={[{ title: 'Speed', description: 'Fast path' }]} />)
    expect(screen.getByText('Speed')).toBeTruthy()
    expect(screen.getByText('Fast path')).toBeTruthy()
    expect(() => unmount()).not.toThrow()
  })

  it('shiny-text renders text and unmounts', () => {
    reduceMotion = false
    const { unmount } = render(<ShinyText text="Shine on" />)
    expect(screen.getByText('Shine on')).toBeTruthy()
    expect(() => unmount()).not.toThrow()
  })

  it('aurora renders foreground content and unmounts', () => {
    reduceMotion = false
    const { unmount } = render(
      <Aurora ariaLabel="Aurora demo">
        <span>Aurora kid</span>
      </Aurora>,
    )
    expect(screen.getByText('Aurora kid')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Aurora demo' })).toBeTruthy()
    expect(() => unmount()).not.toThrow()
  })

  it('border-beam renders framed content and unmounts', () => {
    reduceMotion = false
    const { unmount } = render(
      <BorderBeam ariaLabel="Beam demo">
        <span>Beam kid</span>
      </BorderBeam>,
    )
    expect(screen.getByText('Beam kid')).toBeTruthy()
    expect(() => unmount()).not.toThrow()
  })

  it('typing renders words with caret and unmounts', () => {
    reduceMotion = false
    const { container, unmount } = render(<Typing text="hello world" />)
    expect(container.textContent).toContain('hello')
    expect(container.textContent).toContain('world')
    expect(container.querySelector('.magic-typing__caret')).toBeTruthy()
    expect(() => unmount()).not.toThrow()
  })

  it('infinite-cards renders quotes and unmounts', () => {
    reduceMotion = false
    const { unmount } = render(<InfiniteCards items={[{ quote: 'Great product', name: 'Ada' }]} />)
    expect(screen.getAllByText('Great product').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Ada').length).toBeGreaterThan(0)
    expect(() => unmount()).not.toThrow()
  })

  it('text-generate renders headline and unmounts', () => {
    reduceMotion = false
    const { container, unmount } = render(<TextGenerate text="Rise up" />)
    expect(screen.getByLabelText('Rise up')).toBeTruthy()
    expect(container.textContent).toContain('Rise')
    expect(() => unmount()).not.toThrow()
  })

  it('tracing-beam renders blocks and unmounts', () => {
    reduceMotion = false
    const { unmount } = render(
      <TracingBeam>
        <span>Trace me</span>
      </TracingBeam>,
    )
    expect(screen.getByText('Trace me')).toBeTruthy()
    expect(() => unmount()).not.toThrow()
  })

  it('spotlight renders content and unmounts', () => {
    reduceMotion = false
    const { unmount } = render(
      <Spotlight>
        <span>Glow kid</span>
      </Spotlight>,
    )
    expect(screen.getByText('Glow kid')).toBeTruthy()
    expect(() => unmount()).not.toThrow()
  })

  it('tabs renders triggers with active panel and unmounts', () => {
    reduceMotion = false
    const { unmount } = render(
      <Tabs
        tabs={[
          { id: 'a', label: 'Alpha', content: 'Panel A' },
          { id: 'b', label: 'Beta', content: 'Panel B' },
        ]}
      />,
    )
    expect(screen.getByRole('tab', { name: 'Alpha' })).toBeTruthy()
    expect(screen.getByText('Panel A')).toBeTruthy()
    expect(() => unmount()).not.toThrow()
  })

  it('typewriter renders first word with prefix and unmounts', () => {
    reduceMotion = false
    const { container, unmount } = render(
      <Typewriter words={['first', 'second']} prefix="Build " />,
    )
    expect(container.textContent).toContain('first')
    expect(container.textContent).toContain('Build')
    expect(() => unmount()).not.toThrow()
  })
})
