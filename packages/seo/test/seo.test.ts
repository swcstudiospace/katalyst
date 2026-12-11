import { describe, expect, it } from '@rstest/core'
import { JSDOM } from 'jsdom'
import { buildLinks, buildMeta, renderMetaToString, type SeoInput } from '../src/index'

const fullInput: SeoInput = {
  title: 'Katalyst — "Full" Stack & More',
  description: 'Multithreaded React, <honestly> measured.',
  canonical: 'https://katalyst.dev/docs',
  image: 'https://katalyst.dev/social.png',
  siteName: 'Katalyst',
  keywords: ['react', 'multithreading'],
}

describe('buildMeta / buildLinks', () => {
  it('emits the baseline descriptors in stable order', () => {
    const meta = buildMeta({ title: 'Plain' })
    expect(meta[0]).toEqual({ charSet: 'utf-8' })
    expect(meta[2]).toEqual({ title: 'Plain' })
    expect(meta).toContainEqual({ name: 'robots', content: 'index, follow' })
    expect(meta).toContainEqual({ name: 'twitter:card', content: 'summary' })
    expect(buildLinks({})).toEqual([])
  })

  it('emits social descriptors when the full input is given', () => {
    const meta = buildMeta(fullInput)
    expect(meta).toContainEqual({ property: 'og:image', content: fullInput.image })
    expect(meta).toContainEqual({ name: 'twitter:card', content: 'summary_large_image' })
    expect(meta).toContainEqual({ name: 'keywords', content: 'react, multithreading' })
    expect(buildLinks(fullInput)).toEqual([{ rel: 'canonical', href: fullInput.canonical }])
  })
})

describe('client/SSR output parity', () => {
  it('the SSR string round-trips through a DOM back to the descriptors', () => {
    const meta = buildMeta(fullInput)
    const links = buildLinks(fullInput)
    const html = renderMetaToString(meta, links)
    const dom = new JSDOM(`<!doctype html><html><head>${html}</head><body></body></html>`)
    const head = dom.window.document.head

    expect(head.querySelector('title')?.textContent).toBe(fullInput.title)
    expect(head.querySelector('meta[charset]')?.getAttribute('charset')).toBe('utf-8')
    for (const descriptor of meta) {
      if ('name' in descriptor) {
        const el = head.querySelector(`meta[name="${descriptor.name}"]`)
        expect(el?.getAttribute('content')).toBe(descriptor.content)
      }
      if ('property' in descriptor) {
        const el = head.querySelector(`meta[property="${descriptor.property}"]`)
        expect(el?.getAttribute('content')).toBe(descriptor.content)
      }
    }
    expect(head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      fullInput.canonical,
    )
    // Every descriptor produced exactly one element: no drift, no extras.
    expect(head.querySelectorAll('meta, title').length).toBe(meta.length)
    expect(head.querySelectorAll('link').length).toBe(links.length)
  })

  it('escapes attribute and title content', () => {
    const html = renderMetaToString(buildMeta(fullInput))
    expect(html).not.toContain('<honestly>')
    expect(html).toContain('&lt;honestly&gt;')
    expect(html).toContain('&quot;Full&quot;')
    expect(html).toContain('Stack &amp; More')
  })
})
