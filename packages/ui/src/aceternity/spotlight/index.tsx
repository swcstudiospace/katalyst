'use client'

import type { CSSProperties, ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { follow } from '../../lib/anime'
import './styles.css'

export interface SpotlightProps {
  children: ReactNode
  className?: string
  /** Diameter of the glow blob in px. */
  spotlightSize?: number
}

/**
 * Spotlight — pointer-following glow behind content.
 *
 * Motion: `follow` drives the glow layer (animatable-style pointer tracking,
 * transform-only; the lib owns listeners and reads the rect on enter, never
 * per move, per motion-playbook). Decorative layer is `aria-hidden`. No-JS,
 * touch, and reduced-motion visitors get the content with no glow.
 */
export function Spotlight({ children, className, spotlightSize = 480 }: SpotlightProps) {
  const layerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (window.matchMedia('(hover: none)').matches) return
    const cleanup = follow(layer)
    return () => {
      cleanup?.()
    }
  }, [])

  const cls = ['sp', className].filter(Boolean).join(' ')

  return (
    <div className={cls}>
      <div
        ref={layerRef}
        className="sp-layer"
        aria-hidden="true"
        style={{ '--sp-size': `${spotlightSize}px` } as CSSProperties}
      />
      <div className="sp-content">{children}</div>
    </div>
  )
}
