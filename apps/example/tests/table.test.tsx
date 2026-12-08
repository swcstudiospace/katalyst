import { describe, expect, it } from '@rstest/core'
import { fireEvent, render, screen } from '@testing-library/react'
import PeopleTable from '../src/showcase/PeopleTable'

function renderedNames(container: HTMLElement): Array<string> {
  return Array.from(container.querySelectorAll('tbody tr')).map(
    (tr) => tr.querySelectorAll('td')[1]?.textContent ?? '',
  )
}

describe('PeopleTable', () => {
  it('renders all rows', () => {
    const { container } = render(<PeopleTable />)
    expect(renderedNames(container)).toHaveLength(12)
  })

  it('sorts by name when the Name header is clicked', () => {
    const { container } = render(<PeopleTable />)
    const before = renderedNames(container)
    fireEvent.click(screen.getByRole('button', { name: /name/i }))
    const after = renderedNames(container)
    expect(after).toEqual([...before].sort((a, b) => a.localeCompare(b)))
  })
})
