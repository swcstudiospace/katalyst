# @swcstudio/seo

The framework's SEO/meta surface (SPE-47623). One `SeoInput` produces
two renderings that cannot drift:

- `buildMeta` / `buildLinks` — descriptor arrays in the TanStack
  Router `head()` shape, for client head managers (EMP apps, the
  Start server template).
- `renderMetaToString` — the exact HTML an SSR shell writes into
  `<head>`, derived from the descriptors and nothing else.

The package's parity test round-trips the SSR string through a DOM
and compares it element-for-element against the descriptors: a
client/SSR divergence is a failing test, not a silent SEO defect.

```ts
import { buildLinks, buildMeta, renderMetaToString } from '@swcstudio/seo'

const input = {
  title: 'Katalyst',
  description: 'Isomorphic multithreaded compute for React.',
  canonical: 'https://katalyst.dev/',
  image: 'https://katalyst.dev/social.png',
  siteName: 'Katalyst',
}

const meta = buildMeta(input) // for head() descriptor consumers
const headHtml = renderMetaToString(meta, buildLinks(input)) // for SSR shells
```
