/**
 * Per-route head management on `@swcstudio/seo` (SPE-47637).
 *
 * The marketing app is a client-rendered EMP app, so each page
 * applies the package's descriptor array to the live document:
 * `buildMeta` is the single source (the same descriptors the SSR
 * shell renders via `renderMetaToString` — the package's parity
 * test is what keeps the two renderings identical). Tags written
 * here carry a `data-mkt-head` marker and are replaced wholesale
 * on every route change, so a stale description can never survive
 * navigation.
 */

import { buildLinks, buildMeta, type SeoInput } from '@swcstudio/seo'
import { useEffect } from 'react'

const MARKER = 'data-mkt-head'

function applyMeta(input: SeoInput): void {
  const meta = buildMeta(input)
  const links = buildLinks(input)
  document.querySelectorAll(`[${MARKER}]`).forEach((node) => {
    node.remove()
  })
  for (const descriptor of meta) {
    if ('title' in descriptor) {
      document.title = descriptor.title
      continue
    }
    const element = document.createElement('meta')
    if ('charSet' in descriptor) {
      element.setAttribute('charset', descriptor.charSet)
    } else if ('name' in descriptor) {
      element.setAttribute('name', descriptor.name)
      element.setAttribute('content', descriptor.content)
    } else if ('property' in descriptor) {
      element.setAttribute('property', descriptor.property)
      element.setAttribute('content', descriptor.content)
    } else if ('httpEquiv' in descriptor) {
      element.setAttribute('http-equiv', descriptor.httpEquiv)
      element.setAttribute('content', descriptor.content)
    } else {
      // A future descriptor shape this hook does not know: skip it
      // rather than write an undefined attribute into the head.
      continue
    }
    element.setAttribute(MARKER, '')
    document.head.appendChild(element)
  }
  for (const link of links) {
    const element = document.createElement('link')
    element.setAttribute('rel', link.rel)
    element.setAttribute('href', link.href)
    element.setAttribute(MARKER, '')
    document.head.appendChild(element)
  }
}

/** Apply a page's SEO descriptors on mount and on input change. */
export function useSeo(input: SeoInput): void {
  const key = JSON.stringify(input)
  useEffect(() => {
    applyMeta(JSON.parse(key) as SeoInput)
  }, [key])
}
