'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { wordsRise } from '../../lib/anime'
import './styles.css'

export interface TypewriterWord {
  text: string
}

export interface TypewriterProps {
  words: Array<string | TypewriterWord>
  className?: string
  /** Leading static text rendered before the cycling word. */
  prefix?: string
  /** Keep cycling after the last word. Defaults to true. */
  loop?: boolean
  /** How long each word holds before swapping (reading hold). */
  dwellMs?: number
}

const DEFAULT_DWELL_MS = 2000

/**
 * Typewriter — cycling words with a rising swap and a caret.
 *
 * Motion: each swap calls `wordsRise` on the word node (clipped rise, ~600ms
 * `out(3)`; no blur per motion-playbook). The caret blinks via an
 * opacity-only CSS step animation — no width animation. First paint and
 * no-JS readers see the first word statically; reduced motion pins it there.
 */
export function Typewriter({
  words,
  className,
  prefix,
  loop = true,
  dwellMs = DEFAULT_DWELL_MS,
}: TypewriterProps) {
  const normalized = useMemo<TypewriterWord[]>(
    () => words.map((w) => (typeof w === 'string' ? { text: w } : w)),
    [words],
  )
  const [index, setIndex] = useState(0)
  const wordRef = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    if (normalized.length < 2) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (!loop && index >= normalized.length - 1) return
    const timer = window.setTimeout(() => {
      setIndex((i) => (i + 1) % normalized.length)
    }, dwellMs)
    return () => window.clearTimeout(timer)
  }, [index, normalized.length, loop, dwellMs])

  useEffect(() => {
    const expected = normalized[index % normalized.length]
    const node = wordRef.current
    if (!node || !expected || normalized.length < 2) return
    if (node.textContent !== expected.text) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    return wordsRise(node)
  }, [index, normalized])

  if (normalized.length === 0) return null

  const current = normalized[index % normalized.length]
  const cls = ['tw', className].filter(Boolean).join(' ')

  return (
    <span className={cls}>
      {prefix ? <span className="tw-prefix">{prefix}</span> : null}
      <span className="tw-slot">
        <span
          // eslint-disable-next-line react/no-array-index-key
          key={index}
          ref={wordRef}
          className="tw-word"
          aria-live="polite"
          aria-atomic="true"
        >
          {current.text}
        </span>
      </span>
      <span className="tw-caret" aria-hidden="true" />
      <span className="tw-sr">{normalized.map((w) => w.text).join(', ')}</span>
    </span>
  )
}
