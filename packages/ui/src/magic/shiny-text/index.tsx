import { useEffect, useRef } from 'react'
import { reveal } from '../../lib/anime'
import './styles.css'

export interface ShinyTextProps {
  text: string
  className?: string
}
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
 * Shimmering headline text. The sheen is a CSS background sweep in brand
 * greens; arrival is a one-shot `reveal(el)`. The text is a plain node,
 * so it reads with JS disabled; reduced motion renders it static.
 */
export function ShinyText({ text, className = '' }: ShinyTextProps) {
  const ref = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const cleanup = reveal(el) as unknown
    return () => {
      teardown(cleanup)
    }
  }, [])

  return (
    <span ref={ref} className={['magic-shiny-text', className].filter(Boolean).join(' ')}>
      {text}
    </span>
  )
}
