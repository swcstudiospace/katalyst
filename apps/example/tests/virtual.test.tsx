import { beforeAll, describe, expect, it } from '@rstest/core'
import { render } from '@testing-library/react'
import VirtualList from '../src/showcase/VirtualList'

// jsdom has no layout, and TanStack Virtual measures the scroll element
// via clientWidth/clientHeight — define them so the virtualizer can
// compute a real window over the 500 rows.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 800,
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 320,
  })
})

describe('VirtualList', () => {
  it('renders only a window subset of the 500 rows', () => {
    const { container } = render(<VirtualList />)
    const rendered = container.querySelectorAll('.virtual-row')
    expect(rendered.length).toBeGreaterThan(0)
    expect(rendered.length).toBeLessThan(100)
    const text = container.querySelector('.virtual-scroll')?.textContent ?? ''
    expect(text).toContain('#1')
    expect(text).not.toContain('#500')
  })
})
