import { createFileRoute } from '@tanstack/react-router'
import { getNotesPage } from '../server-fns'

/**
 * The protected page (SPE-47633): its loader runs the
 * `getNotesPage` server function during SSR. Signed-in readers
 * get their notes server-rendered; anonymous readers get the
 * sign-in prompt and no note content.
 */
export const Route = createFileRoute('/notes')({
  loader: async () => getNotesPage(),
  component: NotesPage,
})

function NotesPage() {
  const { user, notes } = Route.useLoaderData()
  if (!user) {
    return (
      <main>
        <h1>Notes</h1>
        <p>
          <a href="/sign-in">Sign in</a> to see your notes.
        </p>
      </main>
    )
  }
  return (
    <main>
      <h1>Notes</h1>
      <p>Signed in as {user.email}</p>
      <ul>
        {notes.map((note) => (
          <li key={note.id}>
            {note.body} — {note.author}
          </li>
        ))}
      </ul>
    </main>
  )
}
