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
      <h1>Katalyst x TanStack Start — EMP spike</h1>
      <p>{message}</p>
    </main>
  )
}
