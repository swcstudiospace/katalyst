import { useForm } from '@tanstack/react-form'
import { useState } from 'react'
import { ageSchema, emailSchema, nameSchema } from './personSchema'

/**
 * Field errors arrive as strings from function validators and as
 * Standard Schema issue objects from schema validators; render the
 * message either way.
 */
function errorText(error: unknown): string {
  if (typeof error === 'string') {
    return error
  }
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message)
  }
  return String(error)
}

export default function PersonForm() {
  const [submittedName, setSubmittedName] = useState<string | null>(null)

  const form = useForm({
    defaultValues: {
      name: '',
      email: '',
      age: 18,
    },
    onSubmit: async ({ value }) => {
      setSubmittedName(value.name)
    },
  })

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void form.handleSubmit()
      }}
    >
      <form.Field name="name" validators={{ onChange: nameSchema }}>
        {(field) => (
          <div>
            <label htmlFor="person-name">Full name</label>
            <input
              id="person-name"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
            />
            {field.state.meta.isTouched && field.state.meta.errors.length ? (
              <div className="field-error">{field.state.meta.errors.map(errorText).join(', ')}</div>
            ) : null}
          </div>
        )}
      </form.Field>

      <form.Field name="email" validators={{ onChange: emailSchema }}>
        {(field) => (
          <div>
            <label htmlFor="person-email">Email</label>
            <input
              id="person-email"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
            />
            {field.state.meta.isTouched && field.state.meta.errors.length ? (
              <div className="field-error">{field.state.meta.errors.map(errorText).join(', ')}</div>
            ) : null}
          </div>
        )}
      </form.Field>

      <form.Field name="age" validators={{ onChange: ageSchema }}>
        {(field) => (
          <div>
            <label htmlFor="person-age">Age</label>
            <input
              id="person-age"
              type="number"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.valueAsNumber || 0)}
            />
            {field.state.meta.isTouched && field.state.meta.errors.length ? (
              <div className="field-error">{field.state.meta.errors.map(errorText).join(', ')}</div>
            ) : null}
          </div>
        )}
      </form.Field>

      <button type="submit">Save person</button>
      {submittedName ? <p role="status">Saved {submittedName}</p> : null}
    </form>
  )
}
