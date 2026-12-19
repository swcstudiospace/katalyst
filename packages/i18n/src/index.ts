/**
 * Internationalisation runtime (SPE-47631). Catalogues are plain
 * objects keyed by message id; the key type is derived from the
 * fallback catalogue, so `t()` only accepts keys that exist.
 * Locale resolution negotiates exact → language-only → fallback.
 * Missing keys are loud in development (throw) and graceful in
 * production (the key itself renders, so a gap is visible but the
 * page survives). Numbers, dates and plural categories come from
 * `Intl` — no hand-rolled locale data.
 */
export type MessageCatalog = Record<string, string>

export function defineCatalog<T extends MessageCatalog>(catalog: T): T {
  return catalog
}

export class I18nError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'I18nError'
    this.code = code
  }
}

export type I18nMode = 'development' | 'production'

export interface I18nOptions<TKeys extends string> {
  locale: string
  /** The complete catalogue's locale. Default 'en'. */
  fallbackLocale?: string
  catalogs: Record<string, Partial<Record<TKeys, string>>>
  /** Default: production when NODE_ENV=production, else development. */
  mode?: I18nMode
}

export type TranslateValues = Record<string, string | number>

export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other'

const PLURAL_CATEGORIES: ReadonlyArray<PluralCategory> = [
  'zero',
  'one',
  'two',
  'few',
  'many',
  'other',
]

/**
 * A key that exists only as plural variants (`notes.count.one`,
 * `notes.count.other`) can be addressed by its base (`notes.count`)
 * when a `count` value drives category selection.
 */
export type PluralBaseKey<TKeys extends string> = TKeys extends `${infer Base}.${PluralCategory}`
  ? Base
  : never

export type MessageKey<TKeys extends string> = TKeys | PluralBaseKey<TKeys>

export interface I18n<TKeys extends string> {
  readonly locale: string
  readonly fallbackLocale: string
  t(key: MessageKey<TKeys>, values?: TranslateValues): string
  formatNumber(value: number, options?: Intl.NumberFormatOptions): string
  formatDate(value: Date | number, options?: Intl.DateTimeFormatOptions): string
  /** A view of the same catalogues at another locale (negotiated). */
  withLocale(locale: string): I18n<TKeys>
  has(key: MessageKey<TKeys>): boolean
}

/**
 * Negotiate a requested locale (or preference list, e.g. an
 * Accept-Language order) against the available ones: exact match,
 * then language-only (`de-AT` → `de`), then the fallback.
 */
export function resolveLocale(
  available: ReadonlyArray<string>,
  requested: string | ReadonlyArray<string>,
  fallback: string,
): string {
  const preferences = Array.isArray(requested) ? requested : [requested]
  for (const preference of preferences) {
    if (available.includes(preference)) {
      return preference
    }
    const language = preference.split('-')[0] as string
    const byLanguage = available.find(
      (candidate) => candidate === language || candidate.split('-')[0] === language,
    )
    if (byLanguage) {
      return byLanguage
    }
  }
  return fallback
}

function interpolate(
  template: string,
  values: TranslateValues,
  mode: I18nMode,
  key: string,
): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values[name]
    if (value === undefined) {
      if (mode === 'development') {
        throw new I18nError(
          'missing_interpolation_value',
          `Message "${key}" needs a value for {${name}}`,
        )
      }
      return match
    }
    return String(value)
  })
}

/**
 * The instance is a closure object, not a class: React code
 * destructures hooks (`const { t } = useI18n()`), and methods must
 * survive that.
 */
function buildI18n<TKeys extends string>(options: I18nOptions<TKeys>, locale: string): I18n<TKeys> {
  const fallbackLocale = options.fallbackLocale ?? 'en'
  const catalogs = options.catalogs
  const nodeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env?.NODE_ENV
  const mode: I18nMode = options.mode ?? (nodeEnv === 'production' ? 'production' : 'development')

  const lookup = (key: string): string | undefined =>
    catalogs[locale]?.[key as TKeys] ?? catalogs[fallbackLocale]?.[key as TKeys]

  const instance: I18n<TKeys> = {
    locale,
    fallbackLocale,
    has: (key) => {
      if (lookup(key) !== undefined) {
        return true
      }
      return PLURAL_CATEGORIES.some((category) => lookup(`${key}.${category}`) !== undefined)
    },
    t: (key, values = {}) => {
      let template: string | undefined
      const count = values.count
      if (typeof count === 'number') {
        const category = new Intl.PluralRules(locale).select(count)
        template = lookup(`${key}.${category}`) ?? lookup(`${key}.other`) ?? lookup(key)
      } else {
        template = lookup(key)
      }
      if (template === undefined) {
        if (mode === 'development') {
          throw new I18nError(
            'missing_message',
            `No message for key "${key}" in locale "${locale}" or fallback "${fallbackLocale}"`,
          )
        }
        return key
      }
      return interpolate(template, values, mode, key)
    },
    formatNumber: (value, formatOptions) =>
      new Intl.NumberFormat(locale, formatOptions).format(value),
    formatDate: (value, formatOptions) =>
      new Intl.DateTimeFormat(locale, formatOptions).format(value),
    withLocale: (next) => {
      const negotiated = resolveLocale(Object.keys(catalogs), next, fallbackLocale)
      return buildI18n({ ...options, locale: negotiated, fallbackLocale, mode }, negotiated)
    },
  }
  return instance
}

export function createI18n<TKeys extends string>(options: I18nOptions<TKeys>): I18n<TKeys> {
  const fallbackLocale = options.fallbackLocale ?? 'en'
  const negotiated = resolveLocale(Object.keys(options.catalogs), options.locale, fallbackLocale)
  return buildI18n(options, negotiated)
}
