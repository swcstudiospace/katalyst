/**
 * SEO/meta surface (SPE-47623). One input, two renderings that must
 * never drift: the descriptor array a client head manager consumes
 * (the TanStack Router `head()` shape — the same descriptors the
 * EMP apps and the Start server template already emit) and the HTML
 * string an SSR shell writes into <head>. The parity test round-trips
 * the string through a DOM and compares it against the descriptors,
 * so a divergence between the client and SSR output is a failing
 * test, not a silent SEO defect.
 */

export type MetaDescriptor =
  | { title: string }
  | { charSet: string }
  | { name: string; content: string }
  | { property: string; content: string }
  | { httpEquiv: string; content: string }

export interface LinkDescriptor {
  rel: string
  href: string
  type?: string
  sizes?: string
}

export interface SeoInput {
  title: string
  description?: string
  canonical?: string
  /** Absolute URL of the social image (og:image / twitter:image). */
  image?: string
  type?: 'website' | 'article'
  siteName?: string
  /** Defaults to `index, follow`; pass `noindex` for private pages. */
  robots?: string
  keywords?: ReadonlyArray<string>
}

/** Build the meta descriptor array for a page. Pure; order is stable. */
export function buildMeta(input: SeoInput): Array<MetaDescriptor> {
  const meta: Array<MetaDescriptor> = [
    { charSet: 'utf-8' },
    { name: 'viewport', content: 'width=device-width, initial-scale=1' },
    { title: input.title },
    { name: 'robots', content: input.robots ?? 'index, follow' },
  ]
  if (input.description) {
    meta.push({ name: 'description', content: input.description })
  }
  if (input.keywords && input.keywords.length > 0) {
    meta.push({ name: 'keywords', content: input.keywords.join(', ') })
  }
  meta.push({ property: 'og:title', content: input.title })
  if (input.description) {
    meta.push({ property: 'og:description', content: input.description })
  }
  meta.push({ property: 'og:type', content: input.type ?? 'website' })
  if (input.siteName) {
    meta.push({ property: 'og:site_name', content: input.siteName })
  }
  if (input.canonical) {
    meta.push({ property: 'og:url', content: input.canonical })
  }
  if (input.image) {
    meta.push({ property: 'og:image', content: input.image })
    meta.push({ name: 'twitter:card', content: 'summary_large_image' })
    meta.push({ name: 'twitter:image', content: input.image })
  } else {
    meta.push({ name: 'twitter:card', content: 'summary' })
  }
  meta.push({ name: 'twitter:title', content: input.title })
  if (input.description) {
    meta.push({ name: 'twitter:description', content: input.description })
  }
  return meta
}

/** Build the link descriptor array (canonical today; extensible). */
export function buildLinks(input: Pick<SeoInput, 'canonical'>): Array<LinkDescriptor> {
  return input.canonical ? [{ rel: 'canonical', href: input.canonical }] : []
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function escapeText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function renderMetaDescriptor(descriptor: MetaDescriptor): string {
  if ('title' in descriptor) {
    return `<title>${escapeText(descriptor.title)}</title>`
  }
  if ('charSet' in descriptor) {
    return `<meta charset="${escapeAttribute(descriptor.charSet)}">`
  }
  if ('name' in descriptor) {
    return `<meta name="${escapeAttribute(descriptor.name)}" content="${escapeAttribute(descriptor.content)}">`
  }
  if ('property' in descriptor) {
    return `<meta property="${escapeAttribute(descriptor.property)}" content="${escapeAttribute(descriptor.content)}">`
  }
  return `<meta http-equiv="${escapeAttribute(descriptor.httpEquiv)}" content="${escapeAttribute(descriptor.content)}">`
}

function renderLinkDescriptor(descriptor: LinkDescriptor): string {
  const type = descriptor.type ? ` type="${escapeAttribute(descriptor.type)}"` : ''
  const sizes = descriptor.sizes ? ` sizes="${escapeAttribute(descriptor.sizes)}"` : ''
  return `<link rel="${escapeAttribute(descriptor.rel)}" href="${escapeAttribute(descriptor.href)}"${type}${sizes}>`
}

/**
 * Render descriptors to the exact HTML an SSR shell writes into
 * <head>. Derived from the descriptor arrays and nothing else, so
 * SSR output cannot drift from the client descriptors by accident.
 */
export function renderMetaToString(
  meta: ReadonlyArray<MetaDescriptor>,
  links: ReadonlyArray<LinkDescriptor> = [],
): string {
  return [...meta.map(renderMetaDescriptor), ...links.map(renderLinkDescriptor)].join('\n')
}
