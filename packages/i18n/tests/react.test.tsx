import { describe, expect, it } from '@rstest/core'
import { render, screen } from '@testing-library/react'
import { createI18n, defineCatalog } from '../src/index'
import { I18nProvider, useI18n } from '../src/react'

const en = defineCatalog({
  greeting: 'Hello {name}',
  'app.title': 'Katalyst',
})
type Key = keyof typeof en

const i18n = createI18n<Key>({ locale: 'en', catalogs: { en }, mode: 'development' })

function Greeting() {
  const { t } = useI18n<Key>()
  return <p>{t('greeting', { name: 'Ada' })}</p>
}

describe('react binding', () => {
  it('provides the instance to descendants', () => {
    render(
      <I18nProvider i18n={i18n}>
        <Greeting />
      </I18nProvider>,
    )
    expect(screen.getByText('Hello Ada')).toBeTruthy()
  })

  it('throws outside the provider', () => {
    expect(() => render(<Greeting />)).toThrow('useI18n must be used inside <I18nProvider>')
  })
})
