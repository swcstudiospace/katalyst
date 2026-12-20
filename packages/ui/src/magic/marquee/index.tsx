import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { reveal } from '../../lib/anime'
import './styles.css'

export interface MarqueeProps {
  /** Content blocks laid out in reading order; the row is duplicated once for a seamless loop. */
  items: ReactNode[]
  /** Accessible label for the region. Defaults to "Highlights". */
  ariaLabel?: string
  /** Loop direction. Defaults to "left". */
  direction?: 'left' | 'right'
  /** Loop speed. Defaults to "normal". */
  speed?: 'slow' | 'normal' | 'fast'
  /** Pause the loop while hovered. Defaults to true. */
  pauseOnHover?: boolean
  className?: string
}

/** Run a lib teardown handle: a cleanup fn or an anime-style controller. Unknown shapes are ignored. */
function teardown(handle: unknown): void {
  if (typeof handle === 'function') {
    ;(handle as () => void)()
    return
  }
  if (handle !== null && typeof handle === 'object') {
    const ctl = handle as { revert?: unknown; cancel?: unknown; pause?: unknown }
    if (typeof ctl.revert === 'function') (ctl.revert as () => void)()
    else if (typeof ctl.cancel === 'function') (ctl.cancel as () => void)()
    else if (typeof ctl.pause === 'function') (ctl.pause as () => void)()
  }
}

/**
 * Infinite logo/testimonial row. The loop is a CSS keyframe (transform only);
 * arrival is a one-shot `reveal(el)` entrance. Content is laid out statically
 * so it reads with JS disabled; reduced motion stops the loop and scrolls.
 */
export function Marquee({
  items,
  ariaLabel = 'Highlights',
  direction = 'left',
  speed = 'normal',
  pauseOnHover = true,
  className = '',
}: MarqueeProps) {
  const ref = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const cleanup = reveal(el) as unknown
    return () => {
      teardown(cleanup)
    }
  }, [])

  return (
    <section
      ref={ref}
      aria-label={ariaLabel}
      data-direction={direction}
      data-speed={speed}
      data-pause-on-hover={pauseOnHover || undefined}
      className={['magic-marquee', className].filter(Boolean).join(' ')}
    >
      <div className="magic-marquee__viewport">
        <div className="magic-marquee__track">
          {/* Position is the identity of an item in this caller-ordered row (JSX
              elements are new objects every render, so keying by element identity
              would remount every item on every parent render). */}
          {items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: position is the item's identity, see above
            <div key={`main-${index}`} className="magic-marquee__item">
              {item}
            </div>
          ))}
          {items.map((item, index) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: position is the item's identity, see above
              key={`loop-${index}`}
              className="magic-marquee__item"
              aria-hidden="true"
            >
              {item}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
