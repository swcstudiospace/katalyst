import { describe, expect, it } from '@rstest/core'
import { createI18n, defineCatalog, I18nError, resolveLocale } from '../src/index'

/**
 * The i18n contract suite (SPE-47631): typed catalogues, locale
 * negotiation + fallback chain, Intl formatting, plural selection,
 * and the missing-key behaviour (loud in development, graceful in
 * production).
 */
const en = defineCatalog({
  'app.title': 'Katalyst',
  greeting: 'Hello {name}',
  'notes.count.one': '{count} note',
  'notes.count.other': '{count} notes',
  'only.english': 'Only in English',
})
const de = defineCatalog({
  'app.title': 'Katalyst',
  greeting: 'Hallo {name}',
  'notes.count.one': '{count} Notiz',
  'notes.count.other': '{count} Notizen',
})

type Key = keyof typeof en

function makeI18n(locale: string, mode: 'development' | 'production' = 'development') {
  return createI18n<Key>({
    locale,
    fallbackLocale: 'en',
    catalogs: { en, de },
    mode,
  })
}

export function describeI18nContract(name: string): void {
  describe(`i18n contract: ${name}`, () => {
    it('resolves messages in the active locale with interpolation', () => {
      const i18n = makeI18n('de')
      expect(i18n.locale).toBe('de')
      expect(i18n.t('greeting', { name: 'Ada' })).toBe('Hallo Ada')
      expect(makeI18n('en').t('greeting', { name: 'Ada' })).toBe('Hello Ada')
    })

    it('falls back to the fallback catalogue for untranslated keys', () => {
      const i18n = makeI18n('de')
      expect(i18n.t('only.english')).toBe('Only in English')
      expect(i18n.has('only.english')).toBe(true)
    })

    it('negotiates locales: exact, then language-only, then fallback', () => {
      expect(resolveLocale(['en', 'de'], 'de-AT', 'en')).toBe('de')
      expect(resolveLocale(['en', 'de'], ['fr', 'de'], 'en')).toBe('de')
      expect(resolveLocale(['en', 'de'], 'fr', 'en')).toBe('en')
      expect(makeI18n('de-AT').locale).toBe('de')
      expect(makeI18n('fr').locale).toBe('en')
      const shifted = makeI18n('en').withLocale('de-AT')
      expect(shifted.locale).toBe('de')
      expect(shifted.t('greeting', { name: 'Ada' })).toBe('Hallo Ada')
    })

    it('selects plural categories through Intl.PluralRules', () => {
      const i18n = makeI18n('en')
      expect(i18n.t('notes.count', { count: 1 })).toBe('1 note')
      expect(i18n.t('notes.count', { count: 5 })).toBe('5 notes')
      expect(makeI18n('de').t('notes.count', { count: 2 })).toBe('2 Notizen')
    })

    it('formats numbers and dates through Intl for the active locale', () => {
      expect(makeI18n('en-US').formatNumber(1234.5)).toBe('1,234.5')
      expect(makeI18n('de-DE').formatNumber(1234.5)).toBe('1.234,5')
      const date = new Date(2026, 0, 5)
      expect(makeI18n('en-US').formatDate(date, { dateStyle: 'medium' })).toBe('Jan 5, 2026')
      expect(makeI18n('de-DE').formatDate(date, { dateStyle: 'medium' })).toBe('05.01.2026')
    })

    it('missing keys throw in development and render the key in production', () => {
      const dev = makeI18n('en', 'development')
      expect(() => dev.t('absent.key' as Key)).toThrow(I18nError)
      const prod = makeI18n('en', 'production')
      expect(prod.t('absent.key' as Key)).toBe('absent.key')
      expect(prod.has('absent.key' as Key)).toBe(false)
    })

    it('missing interpolation values throw in development, stay visible in production', () => {
      expect(() => makeI18n('en', 'development').t('greeting')).toThrow(I18nError)
      expect(makeI18n('en', 'production').t('greeting')).toBe('Hello {name}')
    })
  })
}
