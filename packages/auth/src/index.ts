import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { AuthError } from './errors'
import { hashPassword, verifyPassword } from './passwords'

/**
 * Auth & sessions (SPE-47625). The framework's credential and
 * session surface, adapter-first like every v0.4 capability:
 *
 * - `CredentialStore` owns user records (which hold a scrypt
 *   password hash — never plaintext).
 * - `SessionStore` owns session records (which hold a SHA-256 hash
 *   of the session secret — never the secret itself).
 * - `AuthService` composes the two: sign-up, sign-in, authenticate,
 *   sign-out, revoke-all. The embedded adapters are in-memory
 *   (`./memory`); a production adapter implements the same
 *   interfaces and must pass the same contract suite
 *   (`test/contract.ts`).
 *
 * Session tokens are opaque: `<sessionId>.<secret>`. The id finds
 * the record; the secret proves possession, compared by hash in
 * constant time. A tampered token — forged id or forged secret —
 * authenticates as nobody.
 *
 * Federated sign-in, authorization and request-security
 * primitives sit beside the credential core (v0.5.0): `./oidc`
 * verifies provider ID tokens, `./rbac` decides what an
 * authenticated principal may do, `./csrf` issues and verifies
 * signed double-submit tokens, and `./rate-limit` bounds
 * callers by key over any cache-shaped store.
 */

export {
  CsrfError,
  type CsrfProtection,
  type CsrfProtectionOptions,
  createCsrfProtection,
  readCookie,
} from './csrf'
export { AuthError } from './errors'
export { createInMemoryAuthService, InMemoryCredentialStore, InMemorySessionStore } from './memory'
export {
  createOidcVerifier,
  type OidcClaims,
  OidcError,
  type OidcFetch,
  type OidcIdentity,
  type OidcVerifier,
  type OidcVerifierOptions,
} from './oidc'
export { hashPassword, verifyPassword } from './passwords'
export {
  createRateLimiter,
  RateLimitError,
  type RateLimiter,
  type RateLimiterOptions,
  type RateLimitResult,
  type RateLimitStore,
  rateLimitHeaders,
} from './rate-limit'
export {
  type Authorizer,
  createAuthorizer,
  ForbiddenError,
  ownerPolicy,
  type Policy,
  type PolicyResource,
  type Principal,
  type RoleDefinition,
  type RoleDefinitions,
  toPrincipal,
} from './rbac'

export interface UserRecord {
  id: string
  email: string
  /** scrypt hash in the `hashPassword` stored format. Never plaintext. */
  passwordHash: string
  createdAt: Date
}

/** The user shape safe to hand to application code and templates. */
export interface PublicUser {
  id: string
  email: string
  createdAt: Date
}

export interface SessionRecord {
  id: string
  userId: string
  /** SHA-256 (hex) of the session secret. The secret itself is never stored. */
  tokenHash: string
  createdAt: Date
  expiresAt: Date
}

export interface IssuedSession {
  /** The opaque bearer token: `<sessionId>.<secret>`. Shown once, at issue. */
  token: string
  expiresAt: Date
}

export interface CredentialStore {
  /** Must throw `EmailTakenError` when the email is already registered. */
  createUser(record: UserRecord): Promise<UserRecord>
  findUserByEmail(email: string): Promise<UserRecord | null>
  findUserById(id: string): Promise<UserRecord | null>
}

export interface SessionStore {
  createSession(record: SessionRecord): Promise<void>
  findSession(id: string): Promise<SessionRecord | null>
  deleteSession(id: string): Promise<void>
  /** Returns how many sessions were removed. */
  deleteSessionsForUser(userId: string): Promise<number>
}

export class EmailTakenError extends AuthError {
  constructor(email: string) {
    super('email_taken', `An account with email ${email} already exists`)
    this.name = 'EmailTakenError'
  }
}

export class InvalidCredentialsError extends AuthError {
  constructor() {
    // One error for unknown email and wrong password alike: the
    // caller must not be able to tell which half failed.
    super('invalid_credentials', 'Invalid email or password')
    this.name = 'InvalidCredentialsError'
  }
}

export class WeakPasswordError extends AuthError {
  constructor(minLength: number) {
    super('weak_password', `Password must be at least ${minLength} characters`)
    this.name = 'WeakPasswordError'
  }
}

export type AuthEvent =
  | { type: 'sign-up'; userId: string; email: string }
  | { type: 'sign-in'; userId: string; email: string }
  | { type: 'sign-out'; userId: string }
  | { type: 'sessions-revoked'; userId: string; count: number }

export interface AuthServiceOptions {
  credentials: CredentialStore
  sessions: SessionStore
  /** Session lifetime. Default: 7 days. */
  sessionTtlMs?: number
  /** Minimum accepted password length at sign-up. Default: 8. */
  minPasswordLength?: number
  /** Clock override for tests. Default: the system clock. */
  now?: () => Date
  /** Lifecycle hook — wire `@swcstudio/observability` here in apps. */
  onEvent?: (event: AuthEvent) => void
}

const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const DEFAULT_MIN_PASSWORD_LENGTH = 8

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function toPublicUser(record: UserRecord): PublicUser {
  return { id: record.id, email: record.email, createdAt: record.createdAt }
}

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

function secretMatches(secret: string, storedHash: string): boolean {
  const candidate = Buffer.from(hashSecret(secret), 'hex')
  const stored = Buffer.from(storedHash, 'hex')
  return candidate.length === stored.length && timingSafeEqual(candidate, stored)
}

function parseToken(token: string): { sessionId: string; secret: string } | null {
  const dot = token.indexOf('.')
  if (dot <= 0 || dot === token.length - 1) {
    return null
  }
  return { sessionId: token.slice(0, dot), secret: token.slice(dot + 1) }
}

export class AuthService {
  readonly #credentials: CredentialStore
  readonly #sessions: SessionStore
  readonly #sessionTtlMs: number
  readonly #minPasswordLength: number
  readonly #now: () => Date
  readonly #onEvent: ((event: AuthEvent) => void) | undefined
  #dummyHash: Promise<string> | undefined

  constructor(options: AuthServiceOptions) {
    this.#credentials = options.credentials
    this.#sessions = options.sessions
    this.#sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS
    this.#minPasswordLength = options.minPasswordLength ?? DEFAULT_MIN_PASSWORD_LENGTH
    this.#now = options.now ?? (() => new Date())
    this.#onEvent = options.onEvent
  }

  async signUp(input: { email: string; password: string }): Promise<{ user: PublicUser }> {
    const email = normalizeEmail(input.email)
    if (input.password.length < this.#minPasswordLength) {
      throw new WeakPasswordError(this.#minPasswordLength)
    }
    const existing = await this.#credentials.findUserByEmail(email)
    if (existing !== null) {
      throw new EmailTakenError(email)
    }
    const record: UserRecord = {
      id: randomUUID(),
      email,
      passwordHash: await hashPassword(input.password),
      createdAt: this.#now(),
    }
    const created = await this.#credentials.createUser(record)
    this.#onEvent?.({ type: 'sign-up', userId: created.id, email: created.email })
    return { user: toPublicUser(created) }
  }

  async signIn(input: {
    email: string
    password: string
  }): Promise<{ user: PublicUser; session: IssuedSession }> {
    const email = normalizeEmail(input.email)
    const record = await this.#credentials.findUserByEmail(email)
    if (record === null) {
      // Spend the same KDF work as a real verification so response
      // timing does not reveal whether the email exists.
      this.#dummyHash ??= hashPassword('timing-equalisation-dummy')
      await verifyPassword(input.password, await this.#dummyHash)
      throw new InvalidCredentialsError()
    }
    const ok = await verifyPassword(input.password, record.passwordHash)
    if (!ok) {
      throw new InvalidCredentialsError()
    }
    const session = await this.#issueSession(record.id)
    this.#onEvent?.({ type: 'sign-in', userId: record.id, email: record.email })
    return { user: toPublicUser(record), session }
  }

  /**
   * Resolve a bearer token to its user. Returns null for every
   * failure shape — malformed, unknown, tampered, expired — so
   * callers have exactly one unauthenticated branch.
   */
  async authenticate(token: string): Promise<{ user: PublicUser; session: SessionRecord } | null> {
    const parsed = parseToken(token)
    if (parsed === null) {
      return null
    }
    const record = await this.#sessions.findSession(parsed.sessionId)
    if (record === null) {
      return null
    }
    if (!secretMatches(parsed.secret, record.tokenHash)) {
      return null
    }
    if (record.expiresAt.getTime() <= this.#now().getTime()) {
      await this.#sessions.deleteSession(record.id)
      return null
    }
    const user = await this.#credentials.findUserById(record.userId)
    if (user === null) {
      return null
    }
    return { user: toPublicUser(user), session: record }
  }

  async signOut(token: string): Promise<void> {
    const parsed = parseToken(token)
    if (parsed === null) {
      return
    }
    const record = await this.#sessions.findSession(parsed.sessionId)
    if (record !== null && secretMatches(parsed.secret, record.tokenHash)) {
      await this.#sessions.deleteSession(record.id)
      this.#onEvent?.({ type: 'sign-out', userId: record.userId })
    }
  }

  async revokeAllSessions(userId: string): Promise<number> {
    const count = await this.#sessions.deleteSessionsForUser(userId)
    this.#onEvent?.({ type: 'sessions-revoked', userId, count })
    return count
  }

  async #issueSession(userId: string): Promise<IssuedSession> {
    const secret = randomBytes(32).toString('base64url')
    const createdAt = this.#now()
    const expiresAt = new Date(createdAt.getTime() + this.#sessionTtlMs)
    const record: SessionRecord = {
      id: randomUUID(),
      userId,
      tokenHash: hashSecret(secret),
      createdAt,
      expiresAt,
    }
    await this.#sessions.createSession(record)
    return { token: `${record.id}.${secret}`, expiresAt }
  }
}

export function createAuthService(options: AuthServiceOptions): AuthService {
  return new AuthService(options)
}
