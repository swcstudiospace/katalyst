import { createFileRoute } from '@tanstack/react-router'
import { i18nFor } from '../../catalogs'

/**
 * Localised greeting (SPE-47633): `?locale=de&name=Ada&count=2`
 * exercises the i18n runtime end to end — negotiation (de-AT
 * resolves to de), interpolation, and plural-category selection.
 */
export const Route = createFileRoute('/api/greeting')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const params = new URL(request.url).searchParams
        const i18n = i18nFor(params.get('locale') ?? undefined)
        const name = params.get('name') ?? 'world'
        const count = Number(params.get('count') ?? '1')
        return Response.json({
          locale: i18n.locale,
          title: i18n.t('app.title'),
          greeting: i18n.t('greeting', { name }),
          notes: i18n.t('notes.count', { count: Number.isFinite(count) ? count : 1 }),
        })
      },
    },
  },
})
