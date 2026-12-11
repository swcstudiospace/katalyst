# @swcstudio/auth

Auth & sessions for Katalyst (SPE-47625): credential verification
and opaque session tokens behind two adapter interfaces, with an
embedded in-memory adapter pair that CI proves the contract
against.

## Shape

- `CredentialStore` — user records. A record holds a **scrypt
  password hash** (`hashPassword` / `verifyPassword` from
  `node:crypto`; OWASP interactive-login parameters, fresh salt per
  hash, parameters stored with the hash). Plaintext is never
  stored, logged or returned.
- `SessionStore` — session records. A record holds the **SHA-256
  hash of the session secret**; the bearer token
  (`<sessionId>.<secret>`) is shown exactly once, at issue.
- `AuthService` — composes the stores: `signUp`, `signIn`,
  `authenticate`, `signOut`, `revokeAllSessions`. Unknown email and
  wrong password produce the same `InvalidCredentialsError` (and
  the same KDF work, so timing does not enumerate users). Every
  token failure — malformed, unknown, tampered, expired — resolves
  to `null` from `authenticate`.

```ts
import { createInMemoryAuthService } from '@swcstudio/auth'

const auth = createInMemoryAuthService()
await auth.signUp({ email: 'ada@example.com', password: 'correct horse' })
const { session } = await auth.signIn({ email: 'ada@example.com', password: 'correct horse' })
const resolved = await auth.authenticate(session.token) // { user, session } | null
```

## Adapters

`InMemoryCredentialStore` / `InMemorySessionStore` are the embedded
adapters (tests, demos, single-process apps). A production adapter
— database-backed users, a shared session store — implements the
same interfaces and must pass the shared contract suite in
`test/contract.ts` (`describeAuthContract`) against itself.

The server template (`apps/start-rsbuild`) wires this package into
`/api/sign-in` + `/api/me` routes; see
`.planning/research/AUTH-TEMPLATE-PROOF.md` for the over-HTTP proof
under Node and Deno.
