import type { CSSProperties, ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { reveal } from '../../lib/anime'
import './styles.css'

export interface MeteorsProps {
  /** Number of streaks. Defaults to 20. */
  count?: number
  /** Optional foreground content rendered above the meteor layer. */
  children?: ReactNode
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

const MAX_METEORS = 60

/**
 * Ambient meteor shower behind content. Streaks are CSS keyframes
 * (transform + opacity only) with deterministic per-streak offsets so
 * server and client render agree; arrival is a one-shot `reveal(el)`.
 * The streak layer is aria-hidden; foreground children stay accessible.
 */
export function Meteors({ count = 20, children, className = '' }: MeteorsProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const safeCount = Math.max(0, Math.min(MAX_METEORS, Math.floor(count)))

  useEffect(() => {
    const el = ref.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const cleanup = reveal(el) as unknown
    return () => {
      teardown(cleanup)
    }
  }, [])

  return (
    <div className={['magic-meteors', className].filter(Boolean).join(' ')} ref={ref}>
      <div className="magic-meteors__sky" aria-hidden="true">
        {Array.from({ length: safeCount }, (_, index) => {
          // Deterministic spread: no hydration mismatch, no per-frame work.
          const left = (index * 61 + 7) % 100
          const delay = ((index * 1.37) % 6).toFixed(2)
          const duration = (4 + ((index * 7) % 5) + (index % 3) * 0.6).toFixed(2)
          const style = {
            '--meteor-left': `${left}%`,
            animationDelay: `${delay}s`,
            animationDuration: `${duration}s`,
          } as CSSProperties
          return (
            <span
              key={`meteor-${left}-${delay}-${duration}`}
              className="magic-meteors__meteor"
              style={style}
            />
          )
        })}
      </div>
      {children == null ? null : <div className="magic-meteors__content">{children}</div>}
    </div>
  )
}
