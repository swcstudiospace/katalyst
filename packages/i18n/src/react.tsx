import { createContext, type ReactNode, useContext } from 'react'
import type { I18n } from './index'

/**
 * React binding for `@swcstudio/i18n` (SPE-47631), following the
 * `@swcstudio/react` provider/hook shape: one context, a provider
 * that takes the instance, and a hook that throws outside it.
 */
const I18nContext = createContext<I18n<string> | null>(null)

export interface I18nProviderProps<TKeys extends string> {
  i18n: I18n<TKeys>
  children: ReactNode
}

export function I18nProvider<TKeys extends string>({ i18n, children }: I18nProviderProps<TKeys>) {
  return <I18nContext.Provider value={i18n as I18n<string>}>{children}</I18nContext.Provider>
}

export function useI18n<TKeys extends string = string>(): I18n<TKeys> {
  const i18n = useContext(I18nContext)
  if (!i18n) {
    throw new Error('useI18n must be used inside <I18nProvider>')
  }
  return i18n as I18n<TKeys>
}
