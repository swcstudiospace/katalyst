import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { reveal } from '../../lib/anime'
import './styles.css'

export interface BentoCard {
  title: string
  description?: string
  /** Column span on wide viewports. Defaults to "sm". */
  span?: 'sm' | 'md' | 'lg'
  icon?: ReactNode
}

export interface BentoProps {
  items: BentoCard[]
  ariaLabel?: string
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
 * Bento feature grid. Layout is pure CSS grid — no layout animation,
 * only a one-shot `reveal(el)` arrival and a micro hover lift.
 * Static markup, so content reads with JS disabled.
 */
export function Bento({ items, ariaLabel = 'Features', className = '' }: BentoProps) {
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
      className={['magic-bento', className].filter(Boolean).join(' ')}
    >
      {items.map((item) => (
        <article
          key={`${item.title}::${item.span ?? 'sm'}::${item.description ?? ''}`}
          className="magic-bento__card"
          data-span={item.span ?? 'sm'}
        >
          {item.icon == null ? null : (
            <div className="magic-bento__icon" aria-hidden="true">
              {item.icon}
            </div>
          )}
          <h3 className="magic-bento__title">{item.title}</h3>
          {item.description == null ? null : (
            <p className="magic-bento__description">{item.description}</p>
          )}
        </article>
      ))}
    </section>
  )
}
