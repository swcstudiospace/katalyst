'use client'

import type { ReactNode } from 'react'
import { Children, useEffect, useRef } from 'react'
import { reveal } from '../../lib/anime'
import './styles.css'

export interface TracingBeamProps {
  children: ReactNode
  className?: string
}

/**
 * TracingBeam — scroll progress rail beside content that reveals per block.
 *
 * Motion: `reveal` on each block wrapper (fade/rise in, hold while read,
 * leave on exit — scrub-shaped per motion-playbook; the lib owns observers).
 * The rail fill uses `scaleY` transforms only — never width/height. Layout is
 * read once, cached, and re-read only on real width changes. Blocks are
 * visible by default, so no-JS and reduced-motion readers lose nothing.
 */
export function TracingBeam({ children, className }: TracingBeamProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const fillRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const root = rootRef.current
    const fill = fillRef.current
    if (!root || !fill) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const cleanups = Array.from(root.querySelectorAll<HTMLElement>('[data-tb-reveal]'), (el) =>
      reveal(el),
    )

    let top = 0
    let range = 1
    const measure = () => {
      const rect = root.getBoundingClientRect()
      top = rect.top + window.scrollY
      range = Math.max(1, rect.height - window.innerHeight)
    }
    measure()

    let resizeTimer = 0
    let lastWidth = window.innerWidth
    const onResize = () => {
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        if (Math.abs(window.innerWidth - lastWidth) < 2) return
        lastWidth = window.innerWidth
        measure()
        update()
      }, 220)
    }

    let raf = 0
    const update = () => {
      raf = 0
      const p = Math.min(1, Math.max(0, (window.scrollY - top + window.innerHeight * 0.5) / range))
      fill.style.transform = `scaleY(${p})`
    }
    const onScroll = () => {
      if (raf === 0) raf = window.requestAnimationFrame(update)
    }

    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize)

    return () => {
      cleanups.forEach((animation) => {
        animation.revert()
      })
      window.clearTimeout(resizeTimer)
      if (raf !== 0) window.cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  const cls = ['tb', className].filter(Boolean).join(' ')

  return (
    <div ref={rootRef} className={cls}>
      <div className="tb-rail" aria-hidden="true">
        <div className="tb-track" />
        <div ref={fillRef} className="tb-fill" />
      </div>
      <div className="tb-content">
        {Children.map(children, (child) => (
          <div className="tb-block" data-tb-reveal>
            {child}
          </div>
        ))}
      </div>
    </div>
  )
}
