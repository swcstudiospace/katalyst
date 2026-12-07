import PeopleTable from '../showcase/PeopleTable'
import PersonForm from '../showcase/PersonForm'
import VirtualList from '../showcase/VirtualList'

export default function ShowcasePage() {
  return (
    <div className="showcase">
      <h1>TanStack showcase</h1>

      <section>
        <h2>Table — sortable people</h2>
        <PeopleTable />
      </section>

      <section>
        <h2>Form — validated person</h2>
        <PersonForm />
      </section>

      <section>
        <h2>Virtual — 500 rows, windowed</h2>
        <VirtualList />
      </section>
    </div>
  )
}
