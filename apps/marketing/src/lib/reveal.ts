/**
 * Scroll-reveal for marketing sections — the apps/example pattern
 * (SPE-47636): JS arms the hidden state (the `js-reveal` class on
 * <html>) and an IntersectionObserver reveals each `.reveal`
 * section as it arrives. Without JS — or under reduced motion,
 * where the CSS never hides — nothing is ever hidden.
 */

import { useEffect } from 'react'

export function useReveal(): void {
  useEffect(() => {
    const root = document.documentElement
    root.classList.add('js-reveal')
    const elements = Array.from(document.querySelectorAll('.reveal'))
    if (typeof IntersectionObserver === 'undefined') {
      for (const el of elements) {
        el.classList.add('is-visible')
      }
      return () => {
        root.classList.remove('js-reveal')
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible')
            observer.unobserve(entry.target)
          }
        }
      },
      { threshold: 0.15 },
    )
    for (const el of elements) {
      observer.observe(el)
    }
    return () => {
      observer.disconnect()
      root.classList.remove('js-reveal')
    }
  }, [])
}
