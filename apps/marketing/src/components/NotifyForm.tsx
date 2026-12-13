/**
 * Launch-list signup — the marketing site's one real form
 * (SPE-47637). It dogfoods the framework's own surface:
 *
 * - validation runs through `@swcstudio/validation` against the
 *   schema shared with the endpoint (`../lib/subscribeSchema`);
 * - submission POSTs JSON to `/api/subscribe`, the serverless
 *   endpoint in this app built on the Phase 1 server pattern
 *   (method check, schema-validated body, structured responses);
 * - failure is reported honestly: a network or endpoint failure
 *   shows as an error with the input preserved — never a fake
 *   success, never a spinner forever.
 *
 * The app is a client-rendered SPA (the EMP shell, like the
 * framework's other apps), so the form — like all content here —
 * requires JavaScript to render; no no-JS claim is made for it
 * (corrected in PR #32 review round 2, F-14).
 */

import { validate } from '@swcstudio/validation'
import { type FormEvent, useState } from 'react'
import { subscribeSchema } from '../lib/subscribeSchema'

type FormState =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'recorded' }
  | { kind: 'invalid'; message: string }
  | { kind: 'failed'; message: string }

export default function NotifyForm() {
  const [email, setEmail] = useState('')
  const [state, setState] = useState<FormState>({ kind: 'idle' })

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (state.kind === 'submitting') {
      return
    }
    const result = await validate(subscribeSchema, { email })
    if (!result.success) {
      const first = result.issues[0]
      setState({
        kind: 'invalid',
        message: first ? first.message : 'Enter a valid email address.',
      })
      return
    }
    setState({ kind: 'submitting' })
    try {
      const response = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(result.data),
      })
      if (response.status === 202) {
        setState({ kind: 'recorded' })
        return
      }
      if (response.status === 422) {
        // A 422 with a non-JSON body is still a validation answer,
        // not a network failure — parse defensively and fall back
        // to the generic message below.
        const body = (await response.json().catch(() => null)) as {
          issues?: Array<{ path: string; message: string }>
        } | null
        const first = body?.issues?.[0]
        setState({
          kind: 'invalid',
          message: first
            ? `${first.path ? `${first.path}: ` : ''}${first.message}`
            : 'The endpoint rejected that address.',
        })
        return
      }
      setState({
        kind: 'failed',
        message: `The signup endpoint answered ${response.status}. Your address was not recorded — please try again.`,
      })
    } catch {
      setState({
        kind: 'failed',
        message:
          'The signup endpoint could not be reached. Your address was not recorded — please try again.',
      })
    }
  }

  if (state.kind === 'recorded') {
    return (
      <p className="mkt-form-done" role="status">
        Recorded — one email when v1.0 ships. No newsletter, no tracking.
      </p>
    )
  }

  return (
    <form className="mkt-form" onSubmit={onSubmit} noValidate>
      <label className="mkt-form-label" htmlFor="mkt-notify-email">
        Email for the v1.0 launch note
      </label>
      <div className="mkt-form-row">
        <input
          id="mkt-notify-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={state.kind === 'invalid'}
          disabled={state.kind === 'submitting'}
        />
        <button type="submit" className="mkt-form-button" disabled={state.kind === 'submitting'}>
          {state.kind === 'submitting' ? 'Recording…' : 'Notify me'}
        </button>
      </div>
      {state.kind === 'invalid' || state.kind === 'failed' ? (
        <p className="mkt-form-error" role="alert">
          {state.message}
        </p>
      ) : (
        <p className="mkt-form-note">
          Validated by @swcstudio/validation; recorded by this app’s own /api/subscribe endpoint as
          one line in the deployment log — that log is the list.
        </p>
      )}
    </form>
  )
}
