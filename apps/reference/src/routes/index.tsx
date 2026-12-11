import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({
  component: Home,
})

function Home() {
  return (
    <main>
      <h1>Katalyst Reference App</h1>
      <p>
        Every Phase 2 capability composed in one app: auth, database, storage, email, jobs, cache
        and i18n — see the README for the map.
      </p>
      <nav>
        <a href="/sign-in">Sign in</a> · <a href="/notes">Notes (protected)</a> ·{' '}
        <a href="/api/health">API health</a> ·{' '}
        <a href="/api/greeting?locale=de&name=Ada&count=2">Greeting (de)</a> ·{' '}
        <a href="/api/outbox">Outbox</a>
      </nav>
    </main>
  )
}
