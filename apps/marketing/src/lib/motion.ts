/**
 * Scrubbed page motion for the redesigned marketing pages
 * (SPE-51274, audit G6): the @swcstudio/ui anime helpers —
 * `reveal()` for section reveals, `wordsRise()` for chapter
 * headings, `follow()` for magnetic primary buttons — replace the
 * reveal-once IntersectionObserver hook on those pages.
 *
 * Guarantees kept from the reveal-once system: content is visible
 * without JS (nothing here hides anything in markup or CSS — the
 * anime helpers own the hidden states, and only once they run),
 * and under prefers-reduced-motion no helper is called at all.
 * Every call is guarded: a motion failure must never break a page.
 */

import { follow, reveal, wordsRise } from '@swcstudio/ui/lib/anime'
import { useEffect } from 'react'

export function useAnimeMotion(): void {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    const cleanups: Array<() => void> = []
    for (const el of Array.from(document.querySelectorAll('[data-words-rise]'))) {
      try {
        cleanups.push(wordsRise(el))
      } catch {
        // Motion is decoration; a failed split leaves the heading as-is.
      }
    }
    for (const el of Array.from(document.querySelectorAll('[data-anime-reveal]'))) {
      try {
        reveal(el)
      } catch {
        // Same posture: never let a reveal failure hide or break content.
      }
    }
    for (const el of Array.from(document.querySelectorAll('.mkt-button-primary'))) {
      try {
        const cleanup = follow(el, { strength: 0.25 })
        if (cleanup) {
          cleanups.push(cleanup)
        }
      } catch {
        // Magnetic pull is optional garnish (hover-capable pointers only).
      }
    }
    return () => {
      for (const cleanup of cleanups) {
        cleanup()
      }
    }
  }, [])
}
