import {
  AuthService,
  type AuthServiceOptions,
  type CredentialStore,
  EmailTakenError,
  type SessionRecord,
  type SessionStore,
  type UserRecord,
} from './index'

/**
 * Embedded adapters (SPE-47625): in-memory credential and session
 * stores. These are the adapters CI proves the contract against —
 * no external service, no persistence. A production adapter
 * (database-backed users, a shared session store) implements the
 * same two interfaces and must pass the same contract suite.
 */
export class InMemoryCredentialStore implements CredentialStore {
  readonly #byEmail = new Map<string, UserRecord>()
  readonly #byId = new Map<string, UserRecord>()

  createUser(record: UserRecord): Promise<UserRecord> {
    if (this.#byEmail.has(record.email)) {
      throw new EmailTakenError(record.email)
    }
    this.#byEmail.set(record.email, record)
    this.#byId.set(record.id, record)
    return Promise.resolve(record)
  }

  findUserByEmail(email: string): Promise<UserRecord | null> {
    return Promise.resolve(this.#byEmail.get(email) ?? null)
  }

  findUserById(id: string): Promise<UserRecord | null> {
    return Promise.resolve(this.#byId.get(id) ?? null)
  }
}

export class InMemorySessionStore implements SessionStore {
  readonly #byId = new Map<string, SessionRecord>()

  createSession(record: SessionRecord): Promise<void> {
    this.#byId.set(record.id, record)
    return Promise.resolve()
  }

  findSession(id: string): Promise<SessionRecord | null> {
    return Promise.resolve(this.#byId.get(id) ?? null)
  }

  deleteSession(id: string): Promise<void> {
    this.#byId.delete(id)
    return Promise.resolve()
  }

  deleteSessionsForUser(userId: string): Promise<number> {
    let removed = 0
    for (const [id, record] of this.#byId) {
      if (record.userId === userId) {
        this.#byId.delete(id)
        removed += 1
      }
    }
    return Promise.resolve(removed)
  }
}

/** An `AuthService` wired to fresh in-memory stores — the embedded configuration. */
export function createInMemoryAuthService(
  options?: Omit<AuthServiceOptions, 'credentials' | 'sessions'>,
): AuthService {
  return new AuthService({
    ...options,
    credentials: new InMemoryCredentialStore(),
    sessions: new InMemorySessionStore(),
  })
}
