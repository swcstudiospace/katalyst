# @swcstudio/i18n

Internationalisation runtime for Katalyst (SPE-47631): typed
message catalogues, locale negotiation with a fallback chain,
and `Intl`-backed number/date/plural formatting. The React
binding lives at `@swcstudio/i18n/react`.

```ts
import { createI18n, defineCatalog } from '@swcstudio/i18n'

const en = defineCatalog({
  greeting: 'Hello {name}',
  'notes.count.one': '{count} note',
  'notes.count.other': '{count} notes',
})
const de = defineCatalog({ greeting: 'Hallo {name}' /* … */ })

const i18n = createI18n<keyof typeof en>({
  locale: 'de-AT', // negotiates to 'de'
  fallbackLocale: 'en',
  catalogs: { en, de },
})
i18n.t('greeting', { name: 'Ada' }) // 'Hallo Ada'
i18n.t('notes.count', { count: 2 }) // plural category via Intl.PluralRules
i18n.formatNumber(1234.5) // locale-formatted
```

## Rules

- **Keys are typed** from the fallback catalogue — `t()` rejects
  unknown keys at compile time; plural bases (`notes.count` for
  `notes.count.one`/`.other`) are admitted by the type when a
  `count` value selects the category.
- **Fallback chain** — active locale → fallback locale, per key.
  Locale negotiation: exact → language-only (`de-AT` → `de`) →
  fallback; `resolveLocale` also takes a preference list.
- **Missing keys** — development: `I18nError` (loud). Production:
  the key itself renders (visible, non-fatal). The same split
  applies to missing interpolation values.
- **Formatting is `Intl`** — `formatNumber`, `formatDate`, and
  plural categories via `Intl.PluralRules`; no bundled locale
  data of our own.

React: `<I18nProvider i18n={i18n}>` + `useI18n()` (throws
outside the provider), mirroring the `@swcstudio/react` shape.
