import { fetchProjects } from '@swcstudio/core'
import { useQuery } from '@tanstack/react-query'

export default function HomePage() {
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: () => fetchProjects(),
  })

  return (
    <section>
      <h1>__KATALYST_NAME__</h1>
      <p>
        A no-Vite React framework on EMP + Rspack with the TanStack, Rstack and Vercel ecosystems,
        running on Deno.
      </p>
      <h2>Framework modules</h2>
      {projects.isPending ? <p>Loading modules…</p> : null}
      {projects.isError ? <p>Failed to load modules: {projects.error.message}</p> : null}
      {projects.data ? (
        <ul className="project-list">
          {projects.data.map((project) => (
            <li key={project.id}>
              <strong>{project.name}</strong> <span className="badge">{project.layer}</span>{' '}
              <span className="badge">{project.status}</span>
              <br />
              {project.description}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
