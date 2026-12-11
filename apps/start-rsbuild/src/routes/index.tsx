import { createFileRoute } from '@tanstack/react-router'
import { getServerMessage } from '../server-fns'

export const Route = createFileRoute('/')({
  loader: async () => ({ message: await getServerMessage() }),
  component: Home,
})

function Home() {
  const { message } = Route.useLoaderData()
  return (
    <main>
      <h1>Katalyst Server Template</h1>
      <p>{message}</p>
      <nav>
        <a href="/person">Validated server function</a> · <a href="/api/health">API health</a>
      </nav>
    </main>
  )
}
