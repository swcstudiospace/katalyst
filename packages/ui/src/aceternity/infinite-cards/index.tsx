'use client'

import { useEffect, useRef } from 'react'
import { ticking } from '../../lib/anime'
import './styles.css'

export interface InfiniteCardItem {
  quote: string
  name: string
  title?: string
}

export interface InfiniteCardsProps {
  items: InfiniteCardItem[]
  /** Milliseconds for one full pass of the original set. Calm, entrance-scale default. */
  durationMs?: number
  pauseOnHover?: boolean
  className?: string
}

const DEFAULT_DURATION_MS = 32000

function Card({ item, hidden }: { item: InfiniteCardItem; hidden?: boolean }) {
  return (
    <figure className="ic-card" aria-hidden={hidden || undefined}>
      <blockquote className="ic-quote">
        <p>{item.quote}</p>
      </blockquote>
      <figcaption className="ic-caption">
        <span className="ic-name">{item.name}</span>
        {item.title ? <span className="ic-title">{item.title}</span> : null}
      </figcaption>
    </figure>
  )
}

/** Stable content key — identical cards render identical content. */
function cardKey(item: InfiniteCardItem): string {
  return `${item.name}::${item.title ?? ''}::${item.quote}`
}

/**
 * InfiniteCards — ambient testimonial marquee on a pausable clock.
 *
 * Motion: `ticking` drives translation from the frame timer's own time, so the
 * loop carries on from where it stopped after sleep/backgrounding instead of
 * jumping (motion-playbook ambient recipe). Transform-only, one write per tick.
 * Layout is read once, cached, and re-read only on real width changes.
 * No-JS fallback: the row is a plain scrollable strip, fully readable.
 * Reduced motion: no loop; the strip stays scrollable.
 */
export function InfiniteCards({
  items,
  durationMs = DEFAULT_DURATION_MS,
  pauseOnHover = true,
  className,
}: InfiniteCardsProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const durationRef = useRef(durationMs)
  durationRef.current = durationMs

  useEffect(() => {
    const viewport = viewportRef.current
    const track = trackRef.current
    if (!viewport || !track || items.length === 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    viewport.dataset.loop = 'true'

    let half = track.scrollWidth / 2
    let cancelled = false
    let onScreen = true
    let hovering = false
    let acc = 0
    let prev = -1

    const measure = () => {
      half = track.scrollWidth / 2
    }

    let resizeTimer = 0
    let lastWidth = window.innerWidth
    const onResize = () => {
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        if (Math.abs(window.innerWidth - lastWidth) < 2) return
        lastWidth = window.innerWidth
        measure()
      }, 220)
    }
    window.addEventListener('resize', onResize)

    const io = new IntersectionObserver(
      (entries) => {
        onScreen = entries[0]?.isIntersecting ?? true
      },
      { threshold: 0 },
    )
    io.observe(viewport)

    const onEnter = () => {
      hovering = true
    }
    const onLeave = () => {
      hovering = false
      prev = -1
    }
    if (pauseOnHover) {
      viewport.addEventListener('pointerenter', onEnter)
      viewport.addEventListener('pointerleave', onLeave)
    }

    const clock = ticking((t) => {
      if (cancelled) return
      if (!onScreen || document.hidden || (pauseOnHover && hovering)) {
        prev = -1
        return
      }
      if (prev < 0) prev = t
      const dt = (t - prev) * 1000
      prev = t
      acc += dt
      const span = half || 1
      const raw = durationRef.current
      const period = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_DURATION_MS
      const offset = -((acc / period) * span) % span
      track.style.transform = `translate3d(${offset}px, 0, 0)`
    })

    return () => {
      cancelled = true
      clock.pause()
      window.clearTimeout(resizeTimer)
      window.removeEventListener('resize', onResize)
      io.disconnect()
      if (pauseOnHover) {
        viewport.removeEventListener('pointerenter', onEnter)
        viewport.removeEventListener('pointerleave', onLeave)
      }
      delete viewport.dataset.loop
    }
  }, [items.length, pauseOnHover])

  if (items.length === 0) return null

  const cls = ['ic', className].filter(Boolean).join(' ')

  return (
    <div ref={viewportRef} className={cls}>
      <div ref={trackRef} className="ic-track">
        {items.map((item) => (
          <Card key={cardKey(item)} item={item} />
        ))}
        {items.map((item) => (
          <Card key={`dup::${cardKey(item)}`} item={item} hidden />
        ))}
      </div>
    </div>
  )
}
