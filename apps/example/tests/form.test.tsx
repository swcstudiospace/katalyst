import { describe, expect, it } from '@rstest/core'
import { fireEvent, render, screen } from '@testing-library/react'
import PersonForm from '../src/showcase/PersonForm'

describe('PersonForm', () => {
  it('blocks an invalid submit and shows the email error', async () => {
    render(<PersonForm />)
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'not-an-email' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save person/i }))
    expect(await screen.findByText(/valid email/i)).toBeTruthy()
    expect(screen.queryByText(/saved/i)).toBeNull()
  })

  it('submits valid values', async () => {
    render(<PersonForm />)
    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: 'Ada Lovelace' },
    })
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'ada@example.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save person/i }))
    expect(await screen.findByText(/saved ada lovelace/i)).toBeTruthy()
  })
})
