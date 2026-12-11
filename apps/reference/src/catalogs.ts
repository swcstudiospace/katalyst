import { createI18n, defineCatalog, type I18n } from '@swcstudio/i18n'

/**
 * The reference app's message catalogues (SPE-47633): English is
 * the typed source of truth; German is a partial catalogue riding
 * the fallback chain.
 */
export const en = defineCatalog({
  'app.title': 'Katalyst Reference App',
  greeting: 'Hello {name}',
  'notes.count.one': '{count} note',
  'notes.count.other': '{count} notes',
})

export const de = defineCatalog({
  'app.title': 'Katalyst Referenz-App',
  greeting: 'Hallo {name}',
  'notes.count.one': '{count} Notiz',
  'notes.count.other': '{count} Notizen',
})

export type MessageKey = keyof typeof en

export function i18nFor(locale: string | undefined): I18n<MessageKey> {
  return createI18n<MessageKey>({
    locale: locale ?? 'en',
    fallbackLocale: 'en',
    catalogs: { en, de },
  })
}
