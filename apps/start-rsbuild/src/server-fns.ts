import { createServerFn } from '@tanstack/react-start'
import { personSchema } from './person-schema'

export const getServerMessage = createServerFn({ method: 'GET' }).handler(async () => {
  return 'Hello from the server (TanStack Start server function)'
})

/**
 * The template's validated server function: the input is checked
 * against the shared Standard Schema (person-schema.ts) by Start's
 * own validator path (`~standard.validate`) before this handler
 * runs. Invalid input never reaches the handler — the call throws
 * the schema's issues, which the /person route renders.
 */
export const submitPerson = createServerFn({ method: 'POST' })
  .validator(personSchema)
  .handler(async ({ data }) => {
    return { accepted: true as const, name: data.name }
  })
