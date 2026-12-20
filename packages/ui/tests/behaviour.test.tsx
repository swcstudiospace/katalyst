import { describe, expect, it } from '@rstest/core'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { Spotlight } from '../src/aceternity/spotlight/index'
import { Marquee } from '../src/magic/marquee/index'

// Behaviour proofs for the two High findings of the v0.6 SOTA audit that the
// render-and-unmount smoke tests in ports.test.tsx could not see.

function installMatchMedia(matching: (query: string) => boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: matching(query),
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

describe('Spotlight (UI-01)', () => {
  it('moves the glow layer to the pointer inside the container', async () => {
    // A hover-capable pointer, no reduced-motion preference.
    installMatchMedia((query) => query.includes('hover: hover'))
    const { container } = render(
      <Spotlight>
        <span>Glow kid</span>
      </Spotlight>,
    )
    const root = container.querySelector('.sp') as HTMLElement
    const layer = container.querySelector('.sp-layer') as HTMLElement
    root.getBoundingClientRect = () =>
      ({
        left: 10,
        top: 20,
        right: 410,
        bottom: 220,
        width: 400,
        height: 200,
        x: 10,
        y: 20,
        toJSON: () => ({}),
      }) as DOMRect
    const before = layer.style.transform

    // The layer is `pointer-events: none`, so the events arrive on the container.
    fireEvent.pointerEnter(root, { pointerType: 'mouse', clientX: 110, clientY: 70 })
    fireEvent.pointerMove(root, { pointerType: 'mouse', clientX: 210, clientY: 120 })

    // Pointer (210, 120) minus the container origin (10, 20) is (200, 100).
    await waitFor(() => {
      expect(layer.style.transform).not.toBe(before)
      expect(layer.style.transform).toContain('200')
    })
  })
})

describe('Marquee (UI-02)', () => {
  it('keeps every item mounted when the parent re-renders with fresh JSX', () => {
    // Reduced motion: no entrance animation, only the structure under test.
    installMatchMedia((query) => query.includes('prefers-reduced-motion'))
    const items = () => [<b key="a">One</b>, <i key="b">Two</i>]
    const { container, rerender } = render(<Marquee items={items()} />)
    const before = [...container.querySelectorAll('.magic-marquee__item')]
    expect(before).toHaveLength(4)

    // Every render builds brand-new element objects, as any parent does.
    rerender(<Marquee items={items()} />)
    const after = [...container.querySelectorAll('.magic-marquee__item')]
    expect(after).toHaveLength(4)
    for (const [index, node] of after.entries()) {
      expect(node).toBe(before[index])
    }
  })
})
