import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { ticking } from '../../lib/anime'
import './styles.css'

export interface BorderBeamProps {
  /** Content framed by the beam. */
  children?: ReactNode
  /** One full rotation, in milliseconds. Defaults to 3600. */
  durationMs?: number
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
    const ctl = handle as { revert?: unknown; cancel?: unknown; pause?: unknown; stop?: unknown }
    if (typeof ctl.revert === 'function') (ctl.revert as () => void)()
    else if (typeof ctl.cancel === 'function') (ctl.cancel as () => void)()
    else if (typeof ctl.stop === 'function') (ctl.stop as () => void)()
    else if (typeof ctl.pause === 'function') (ctl.pause as () => void)()
  }
}

/**
 * Card frame with a single looping beam. The rotation is driven by one
 * `ticking((t) => ...)` loop writing `--beam-angle`; the beam itself is a
 * masked conic-gradient border (no width/height/blur animation).
 * Static frame with no JS; still frame under reduced motion.
 */
export function BorderBeam({
  children,
  durationMs = 3600,
  ariaLabel,
  className = '',
}: BorderBeamProps) {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const period = Math.max(600, durationMs)
    // `t` is engine seconds; convert to ms for `period`. One write per tick.
    const stop = ticking((t: number) => {
      const ms = t * 1000
      el.style.setProperty(
        '--beam-angle',
        `${((((ms % period) + period) % period) / period) * 360}deg`,
      )
    }) as unknown
    return () => {
      teardown(stop)
      el.style.removeProperty('--beam-angle')
    }
  }, [durationMs])

  return (
    <div
      ref={ref}
      {...(ariaLabel == null ? {} : { role: 'region' as const, 'aria-label': ariaLabel })}
      className={['magic-border-beam', className].filter(Boolean).join(' ')}
    >
      {children == null ? null : <div className="magic-border-beam__content">{children}</div>}
    </div>
  )
}
