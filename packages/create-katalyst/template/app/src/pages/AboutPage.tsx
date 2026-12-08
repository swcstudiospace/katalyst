export default function AboutPage() {
  return (
    <section>
      <h1>About this stack</h1>
      <p>
        EMP drives this federated app; Rslib builds the framework&apos;s library packages; Rstest
        runs the tests; Rsdoctor is available on demand through the analyze script. TanStack Query
        and Router provide the data and routing layer, and the whole app builds and serves under the
        Deno runtime.
      </p>
      <p>
        Every ecosystem verdict — what is in, what is out, and what is deferred — is recorded in the
        the Katalyst framework repository&apos;s decision log (docs/DECISIONS.md).
      </p>
    </section>
  )
}
