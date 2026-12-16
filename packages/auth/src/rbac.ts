import { AuthError } from './errors'
import type { PublicUser } from './index'

/**
 * Role-based authorization (v0.5.0): named roles carrying
 * permission strings (`notes:write`), single-segment wildcards
 * (`notes:*`, or `*` for everything), role inheritance, and
 * per-resource policies for ownership-style checks that roles
 * alone cannot express.
 *
 * Deliberately storage-free: an app maps its users to roles
 * however it likes (a column, a join table, an IdP claim) and
 * hands the authorizer a `Principal`. `can` never throws;
 * `assertCan` throws `ForbiddenError` for guard-style call
 * sites. Unknown roles grant nothing; unknown permissions are
 * simply not granted — typos fail closed.
 */

export class ForbiddenError extends AuthError {
  constructor(permission: string) {
    super('forbidden', `Missing permission: ${permission}`)
    this.name = 'ForbiddenError'
  }
}

export interface RoleDefinition {
  inherits?: ReadonlyArray<string>
  permissions: ReadonlyArray<string>
}

export type RoleDefinitions = Readonly<Record<string, RoleDefinition | ReadonlyArray<string>>>

export interface Principal {
  userId: string
  roles: ReadonlyArray<string>
}

/** A resource a policy decides about; `ownerId` covers the common case. */
export interface PolicyResource {
  type: string
  ownerId?: string
  [attribute: string]: unknown
}

export type Policy = (context: {
  principal: Principal
  permission: string
  resource: PolicyResource
}) => boolean

export interface Authorizer {
  /** Effective permissions for a set of roles (inheritance expanded). */
  permissionsFor(roles: ReadonlyArray<string>): ReadonlyArray<string>
  hasRole(principal: Principal, role: string): boolean
  /**
   * True when the principal's roles grant `permission` (exact or
   * wildcard) AND, when a resource with a registered policy is
   * given, the policy also allows it.
   */
  can(principal: Principal, permission: string, resource?: PolicyResource): boolean
  /** Guard form of `can`: throws `ForbiddenError` when it would return false. */
  assertCan(principal: Principal, permission: string, resource?: PolicyResource): void
}

function normalize(definitions: RoleDefinitions): Map<string, RoleDefinition> {
  const roles = new Map<string, RoleDefinition>()
  for (const [name, definition] of Object.entries(definitions)) {
    // Deep-copy the arrays: caller-side mutation of the original
    // definition objects after createAuthorizer must not silently
    // change this authorizer's grants.
    if (Array.isArray(definition)) {
      roles.set(name, { permissions: [...definition] })
    } else {
      const source = definition as RoleDefinition
      const copy: RoleDefinition = { permissions: [...source.permissions] }
      if (source.inherits !== undefined) {
        copy.inherits = [...source.inherits]
      }
      roles.set(name, copy)
    }
  }
  return roles
}

function grants(granted: string, permission: string): boolean {
  if (granted === '*' || granted === permission) {
    return true
  }
  if (granted.endsWith(':*')) {
    const prefix = granted.slice(0, -1)
    if (!permission.startsWith(prefix)) {
      return false
    }
    const remainder = permission.slice(prefix.length)
    return remainder !== '' && !remainder.includes(':')
  }
  return false
}

const MAX_PERMISSION_CACHE_ENTRIES = 512

class AuthorizerImpl implements Authorizer {
  readonly #roles: Map<string, RoleDefinition>
  readonly #policies: Map<string, Policy>
  readonly #cache = new Map<string, ReadonlyArray<string>>()

  constructor(definitions: RoleDefinitions, policies: Readonly<Record<string, Policy>>) {
    this.#roles = normalize(definitions)
    this.#policies = new Map(Object.entries(policies))
  }

  permissionsFor(roles: ReadonlyArray<string>): ReadonlyArray<string> {
    // JSON encoding is injective: ['a\nb'] cannot collide with ['a','b'].
    const cacheKey = JSON.stringify([...new Set(roles)].sort())
    const cached = this.#cache.get(cacheKey)
    if (cached) {
      // Refresh LRU position; hand out a copy so callers cannot mutate it.
      this.#cache.delete(cacheKey)
      this.#cache.set(cacheKey, cached)
      return [...cached]
    }
    const permissions = new Set<string>()
    const visited = new Set<string>()
    const visit = (role: string): void => {
      if (visited.has(role)) {
        return
      }
      visited.add(role)
      const definition = this.#roles.get(role)
      if (definition === undefined) {
        return
      }
      for (const permission of definition.permissions) {
        permissions.add(permission)
      }
      for (const parent of definition.inherits ?? []) {
        visit(parent)
      }
    }
    for (const role of roles) {
      visit(role)
    }
    const expanded = [...permissions]
    this.#cache.set(cacheKey, expanded)
    // Bound the cache (LRU): attacker-influenced role strings cannot grow it forever.
    while (this.#cache.size > MAX_PERMISSION_CACHE_ENTRIES) {
      const oldest = this.#cache.keys().next().value
      if (oldest === undefined) break
      this.#cache.delete(oldest)
    }
    return [...expanded]
  }

  hasRole(principal: Principal, role: string): boolean {
    return principal.roles.includes(role)
  }

  can(principal: Principal, permission: string, resource?: PolicyResource): boolean {
    const allowed = this.permissionsFor(principal.roles).some((granted) =>
      grants(granted, permission),
    )
    if (!allowed) {
      return false
    }
    if (resource !== undefined) {
      const policy = this.#policies.get(resource.type)
      if (policy === undefined) {
        // Fail closed: the caller supplied a resource expecting its
        // policy to run. An unregistered (or mistyped) resource type
        // must not silently degrade to the bare permission check.
        return false
      }
      // `can` never throws: a buggy policy fails closed (deny)
      // instead of crashing the guarded handler.
      let allowedByPolicy: boolean
      try {
        allowedByPolicy = policy({ principal, permission, resource })
      } catch {
        return false
      }
      if (!allowedByPolicy) {
        return false
      }
    }
    return true
  }

  assertCan(principal: Principal, permission: string, resource?: PolicyResource): void {
    if (!this.can(principal, permission, resource)) {
      throw new ForbiddenError(permission)
    }
  }
}

/**
 * Create an authorizer from role definitions and optional
 * per-resource-type policies. The role graph is validated
 * eagerly: inheriting an undefined role throws here, at
 * startup, not on the first guarded request.
 */
export function createAuthorizer(
  definitions: RoleDefinitions,
  policies: Readonly<Record<string, Policy>> = {},
): Authorizer {
  const roles = normalize(definitions)
  for (const [name, definition] of roles) {
    for (const parent of definition.inherits ?? []) {
      if (!roles.has(parent)) {
        throw new AuthError('unknown_role', `Role "${name}" inherits undefined role "${parent}"`)
      }
    }
  }
  return new AuthorizerImpl(definitions, policies)
}

/** The common ownership policy: the resource's owner may act on it. */
export const ownerPolicy: Policy = ({ principal, resource }) =>
  resource.ownerId !== undefined && resource.ownerId === principal.userId

/** Adapt an authenticated user + their app-assigned roles to a Principal. */
export function toPrincipal(user: PublicUser, roles: ReadonlyArray<string>): Principal {
  // Copy the roles: aliasing the caller's array would let a later
  // mutation of it silently change this principal's grants.
  return { userId: user.id, roles: [...roles] }
}
