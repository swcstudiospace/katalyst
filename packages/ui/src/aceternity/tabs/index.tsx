'use client'

import type { KeyboardEvent, ReactNode } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { flipMorph, follow } from '../../lib/anime'
import './styles.css'

export interface AceternityTabItem {
  id: string
  label: string
  content: ReactNode
}

export interface TabsProps {
  tabs: AceternityTabItem[]
  defaultId?: string
  className?: string
  onChange?: (id: string) => void
}

/**
 * Tabs — pointer-aware tab strip with a morphing active pill.
 *
 * Motion: `follow` gives the strip a subtle pointer pull (transform-only),
 * `flipMorph` animates the shared pill element from the old tab rect to the
 * new one on click — a click morph, the one place width/height travel is
 * allowed (motion-playbook FAQ recipe: ~UI-scale, `out`-family landing).
 * Under reduced motion the pill snaps with no travel. Full keyboard support
 * (arrows/Home/End, tablist semantics). No-JS fallback: every panel renders
 * visible via the noscript style below.
 */
export function Tabs({ tabs, defaultId, className, onChange }: TabsProps) {
  const [activeId, setActiveId] = useState<string>(defaultId ?? tabs[0]?.id ?? '')
  const baseId = useId()
  const listRef = useRef<HTMLDivElement | null>(null)
  const pillRef = useRef<HTMLSpanElement | null>(null)
  const prevPillRectRef = useRef<DOMRect | null>(null)

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (window.matchMedia('(hover: none)').matches) return
    const cleanup = follow(list)
    return () => {
      cleanup?.()
    }
  }, [])

  useEffect(() => {
    const list = listRef.current
    const pill = pillRef.current
    if (!pill) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // Re-run when the selection changes; only morph once the newly active
    // trigger is in the DOM. The pill remounts per selection, so pass the
    // rect captured before the switch as First.
    if (!list?.querySelector(`[data-tab="${CSS.escape(activeId)}"]`)) return
    const from = prevPillRectRef.current ?? undefined
    prevPillRectRef.current = null
    flipMorph(pill, from)
  }, [activeId])

  if (tabs.length === 0) return null

  const active = tabs.find((t) => t.id === activeId) ?? tabs[0]
  const cls = ['at', className].filter(Boolean).join(' ')

  const select = (id: string) => {
    if (id !== activeId) prevPillRectRef.current = pillRef.current?.getBoundingClientRect() ?? null
    setActiveId(id)
    onChange?.(id)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const ids = tabs.map((t) => t.id)
    const at = ids.indexOf(activeId)
    let next: number | null = null
    if (event.key === 'ArrowRight') next = (at + 1) % ids.length
    else if (event.key === 'ArrowLeft') next = (at - 1 + ids.length) % ids.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = ids.length - 1
    if (next === null) return
    event.preventDefault()
    const id = ids[next]
    select(id)
    listRef.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(id)}"]`)?.focus()
  }

  return (
    <div className={cls}>
      <div
        ref={listRef}
        className="at-list"
        role="tablist"
        aria-label="Sections"
        onKeyDown={onKeyDown}
      >
        {tabs.map((tab) => {
          const selected = tab.id === active.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              data-tab={tab.id}
              aria-selected={selected}
              aria-controls={`${baseId}-${tab.id}`}
              id={`${baseId}-trigger-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              className={selected ? 'at-trigger is-active' : 'at-trigger'}
              onClick={() => select(tab.id)}
            >
              {selected ? <span ref={pillRef} className="at-pill" aria-hidden="true" /> : null}
              <span className="at-label">{tab.label}</span>
            </button>
          )
        })}
      </div>
      {tabs.map((tab) => {
        const selected = tab.id === active.id
        return (
          <div
            key={tab.id}
            role="tabpanel"
            id={`${baseId}-${tab.id}`}
            aria-labelledby={`${baseId}-trigger-${tab.id}`}
            className={selected ? 'at-panel is-active' : 'at-panel'}
          >
            {tab.content}
          </div>
        )
      })}
      <noscript>
        <style>{'.at .at-panel.at-panel{display:block}'}</style>
      </noscript>
    </div>
  )
}
