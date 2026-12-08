import { createServerFn } from '@tanstack/react-start'

export const getServerMessage = createServerFn({ method: 'GET' }).handler(async () => {
  return 'Hello from the server (TanStack Start server function)'
})
