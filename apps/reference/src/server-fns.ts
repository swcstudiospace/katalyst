import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { currentUser, getServices, notesTable } from './services'

/**
 * The notes page's data (SPE-47633): a server function that reads
 * the session cookie from the incoming request (via Start's
 * `getRequest()`), resolves the user through @swcstudio/auth, and
 * only then reads the notes table. Unauthenticated calls resolve
 * `{ user: null, notes: [] }` — note bodies never leave the server
 * for an anonymous reader, including in SSR output.
 */
export const getNotesPage = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await currentUser(getRequest())
  if (!user) {
    return { user: null, notes: [] }
  }
  const services = await getServices()
  const notes = services.db.select(notesTable).orderBy(notesTable.c.createdAt, 'desc').all()
  return { user: { email: user.email }, notes }
})
