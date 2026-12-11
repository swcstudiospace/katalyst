import { createFileRoute } from '@tanstack/react-router'
import { submitPerson } from '../server-fns'

/**
 * The validated-server-function proof page: the loader submits one
 * valid and one invalid person through `submitPerson` during SSR.
 * The valid call returns the handler's result; the invalid call is
 * rejected by the schema before the handler runs, and the loader
 * renders the rejection. Both outcomes are visible in the SSR HTML
 * — this page is what the Node and Deno HTTP proofs assert against.
 */
export const Route = createFileRoute('/person')({
  loader: async () => {
    const accepted = await submitPerson({
      data: { name: 'Ada Lovelace', email: 'ada@example.com', age: 36 },
    })
    let rejected: string | null = null
    try {
      await submitPerson({ data: { name: '', email: 'not-an-email', age: 12 } })
    } catch (error) {
      rejected = error instanceof Error ? error.message : String(error)
    }
    return { accepted, rejected }
  },
  component: PersonPage,
})

function PersonPage() {
  const { accepted, rejected } = Route.useLoaderData()
  return (
    <main>
      <h1>Validated server function</h1>
      <p>Accepted: {accepted.name}</p>
      <p>Rejected: {rejected ?? 'NOT REJECTED'}</p>
    </main>
  )
}
