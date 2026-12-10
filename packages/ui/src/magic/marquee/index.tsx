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

/** Stable keys from node identity/value — never the array index. */
const marqueeKeys = new WeakMap<object, string>()
let marqueeKeySeq = 0

function marqueeKey(item: ReactNode, pass: string, seen: Map<string, number>): string {
  let base: string
  if (item !== null && typeof item === 'object') {
    let k = marqueeKeys.get(item)
    if (k === undefined) {
      k = `n${marqueeKeySeq++}`
      marqueeKeys.set(item, k)
    }
    base = k
  } else {
    base = `${typeof item}:${String(item)}`
  }
  const n = seen.get(base) ?? 0
  seen.set(base, n + 1)
  return n === 0 ? `${pass}-${base}` : `${pass}-${base}-${n}`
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

  const firstKeys = new Map<string, number>()
  const secondKeys = new Map<string, number>()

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
          {items.map((item) => (
            <div key={marqueeKey(item, 'main', firstKeys)} className="magic-marquee__item">
              {item}
            </div>
          ))}
          {items.map((item) => (
            <div
              key={marqueeKey(item, 'loop', secondKeys)}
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
