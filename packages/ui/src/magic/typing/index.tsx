import { useEffect, useMemo, useRef } from 'react'
import { wordsRise } from '../../lib/anime'
import './styles.css'

export interface TypingProps {
  /** Full text; rendered as words so the stagger has units to work with. */
  text: string
  /** Show a blinking caret while the text is present. Defaults to true. */
  showCaret?: boolean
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
 * Word-by-word typing reveal. Words are plain spans (readable with no JS,
 * announced as normal text); the entrance is a single `wordsRise(el)` call
 * with a playbook stagger. The caret blinks on opacity only and is
 * aria-hidden. Static full text under reduced motion.
 */
export function Typing({ text, showCaret = true, ariaLabel, className = '' }: TypingProps) {
  const ref = useRef<HTMLParagraphElement | null>(null)
  const words = useMemo(() => text.split(/\s+/).filter((word) => word.length > 0), [text])

  // Offset-derived keys: stable for the same text, unique for repeated words.
  let offset = 0
  const keyedWords = words.map((word) => {
    const key = `${offset}:${word}`
    offset += word.length + 1
    return { word, key }
  })

  useEffect(() => {
    const el = ref.current
    if (!el || words.length === 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const cleanup = wordsRise(el) as unknown
    return () => {
      teardown(cleanup)
    }
  }, [words])

  return (
    <p
      ref={ref}
      {...(ariaLabel == null ? {} : { role: 'region' as const, 'aria-label': ariaLabel })}
      className={['magic-typing', className].filter(Boolean).join(' ')}
    >
      {keyedWords.map(({ word, key }, i) => (
        <span key={key} className="magic-typing__word">
          {word}
          {i === keyedWords.length - 1 ? '' : ' '}
        </span>
      ))}
      {showCaret && keyedWords.length > 0 ? (
        <span className="magic-typing__caret" aria-hidden="true" />
      ) : null}
    </p>
  )
}
