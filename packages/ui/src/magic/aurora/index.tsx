import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { reveal } from '../../lib/anime'
import './styles.css'

export interface AuroraProps {
  /** Foreground content rendered above the aurora layer. */
  children?: ReactNode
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
 * Ambient aurora backdrop. Three brand-tinted blobs drift on CSS keyframes
 * (transform + opacity only; blur stays static); arrival is a one-shot
 * `reveal(el)`. The blob layer is aria-hidden; foreground children stay
 * accessible. Static with no JS; still frame under reduced motion.
 */
export function Aurora({ children, ariaLabel, className = '' }: AuroraProps) {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const cleanup = reveal(el) as unknown
    return () => {
      teardown(cleanup)
    }
  }, [])

  return (
    <div
      ref={ref}
      {...(ariaLabel == null ? {} : { role: 'region' as const, 'aria-label': ariaLabel })}
      className={['magic-aurora', className].filter(Boolean).join(' ')}
    >
      <div className="magic-aurora__sky" aria-hidden="true">
        <span className="magic-aurora__blob magic-aurora__blob--a" />
        <span className="magic-aurora__blob magic-aurora__blob--b" />
        <span className="magic-aurora__blob magic-aurora__blob--c" />
      </div>
      {children == null ? null : <div className="magic-aurora__content">{children}</div>}
    </div>
  )
}
