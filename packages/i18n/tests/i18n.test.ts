import { describe, expect, it } from '@rstest/core'
import { createI18n, defineCatalog } from '../src'
import { describeI18nContract } from './contract'

describeI18nContract('core runtime')

describe('SOTA-V06 i18n hardening', () => {
  const catalog = defineCatalog({
    'notes.count.one': '{count} note',
    'notes.count.other': '{count} notes',
    plain: 'Plain',
  })

  it('has() resolves plural base keys like t()', () => {
    const i18n = createI18n({ locale: 'en', catalogs: { en: catalog }, mode: 'production' })
    expect(i18n.has('notes.count')).toBe(true)
    expect(i18n.has('plain' as never)).toBe(true)
    expect(i18n.has('absent.key' as never)).toBe(false)
  })

  it('constructs without a process global (browser/Deno)', () => {
    const globals = globalThis as { process?: unknown }
    const original = globals.process
    // @ts-expect-error deliberately remove the Node global
    delete globals.process
    try {
      const i18n = createI18n({ locale: 'en', catalogs: { en: catalog } })
      expect(i18n.t('plain')).toBe('Plain')
    } finally {
      globals.process = original
    }
  })
})
