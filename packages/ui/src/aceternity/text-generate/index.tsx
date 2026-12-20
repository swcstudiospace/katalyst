'use client'

import { useEffect, useRef } from 'react'
import { wordsRise } from '../../lib/anime'
import './styles.css'

export interface TextGenerateProps {
  text: string
  className?: string
  as?: 'h1' | 'h2' | 'h3' | 'p' | 'span' | 'div'
}

/**
 * TextGenerate — headline words that rise from a clipping line.
 *
 * Motion: `wordsRise` on the word scope (clipped rise, ~600ms `out(3)`,
 * ~70ms stagger; no blur per motion-playbook). Runs once when scrolled into
 * view; the lib owns the observer. Initial hidden states are applied only
 * from JS, so no-JS and reduced-motion readers get plain visible text.
 */
export function TextGenerate({ text, className, as = 'p' }: TextGenerateProps) {
  const Tag = as
  const scopeRef = useRef<HTMLSpanElement | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `text` keys the scope element below, so the animation must restart with it
  useEffect(() => {
    const scope = scopeRef.current
    if (!scope) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // `wordsRise` hands back its teardown; running it reverts the split on
    // unmount, under StrictMode, and before a new `text` is animated.
    return wordsRise(scope)
  }, [text])

  const words = text.split(/\s+/).filter(Boolean)
  // Offset-derived keys: stable for the same text, unique for repeated words.
  let offset = 0
  const keyedWords = words.map((word) => {
    const key = `${offset}:${word}`
    offset += word.length + 1
    return { word, key }
  })
  const cls = ['tg', className].filter(Boolean).join(' ')

  return (
    <Tag className={cls} aria-label={text}>
      <span key={text} ref={scopeRef} className="tg-scope" aria-hidden="true">
        {keyedWords.map(({ word, key }, i) => (
          <span key={key} className="tg-clip">
            <span className="tg-word">{word}</span>
            {i < keyedWords.length - 1 ? ' ' : null}
          </span>
        ))}
      </span>
    </Tag>
  )
}
