import { describe, expect, it } from '@rstest/core'
import { createAuthorizer, ForbiddenError, ownerPolicy, toPrincipal } from '../src/index'

const authorizer = createAuthorizer(
  {
    viewer: ['notes:read'],
    editor: { inherits: ['viewer'], permissions: ['notes:write', 'notes:update'] },
    admin: ['admin:*'],
    superadmin: ['*'],
  },
  { note: ownerPolicy },
)

describe('rbac authorizer', () => {
  it('grants exact, inherited, and wildcard permissions; denies everything else', () => {
    const editor = { userId: 'u1', roles: ['editor'] }
    expect(authorizer.can(editor, 'notes:read')).toBe(true)
    expect(authorizer.can(editor, 'notes:write')).toBe(true)
    expect(authorizer.can(editor, 'notes:delete')).toBe(false)
    expect(authorizer.can(editor, 'admin:users')).toBe(false)
    expect(authorizer.can({ userId: 'u2', roles: ['admin'] }, 'admin:users')).toBe(true)
    expect(authorizer.can({ userId: 'u3', roles: ['superadmin'] }, 'anything:at-all')).toBe(true)
    expect(authorizer.can({ userId: 'u4', roles: ['typo-role'] }, 'notes:read')).toBe(false)
    // Single-segment wildcard: empty final segment and multi-segment permissions are not granted.
    expect(authorizer.can({ userId: 'u2', roles: ['admin'] }, 'admin:')).toBe(false)
    expect(authorizer.can({ userId: 'u2', roles: ['admin'] }, 'admin:users:delete-all')).toBe(false)
    expect(authorizer.can({ userId: 'u2', roles: ['admin'] }, 'admin:users')).toBe(true)
    expect(authorizer.permissionsFor(['editor'])).toEqual(
      expect.arrayContaining(['notes:read', 'notes:write', 'notes:update']),
    )
  })

  it('applies resource policies after the permission check', () => {
    const editor = { userId: 'u1', roles: ['editor'] }
    expect(authorizer.can(editor, 'notes:update', { type: 'note', ownerId: 'u1' })).toBe(true)
    expect(authorizer.can(editor, 'notes:update', { type: 'note', ownerId: 'someone-else' })).toBe(
      false,
    )
    expect(() =>
      authorizer.assertCan(editor, 'notes:update', { type: 'note', ownerId: 'someone-else' }),
    ).toThrow(ForbiddenError)
    expect(() => authorizer.assertCan(editor, 'notes:read')).not.toThrow()
  })

  it('fails closed when a resource type has no registered policy', () => {
    const editor = { userId: 'u1', roles: ['editor'] }
    // 'Note' (capitalised) is not the registered 'note' type: the
    // ownership policy must not be silently skipped, even for the owner.
    expect(authorizer.can(editor, 'notes:update', { type: 'Note', ownerId: 'u1' })).toBe(false)
    expect(authorizer.can(editor, 'notes:update', { type: 'document', ownerId: 'u1' })).toBe(false)
  })

  it('copies the roles array when adapting a user to a principal', () => {
    const roles = ['viewer']
    const principal = toPrincipal({ id: 'u9', email: 'x@y.z', createdAt: new Date(0) }, roles)
    roles.push('admin')
    expect(principal.roles).toEqual(['viewer'])
  })

  it('validates the role graph eagerly and adapts users to principals', () => {
    expect(() => createAuthorizer({ broken: { inherits: ['ghost'], permissions: [] } })).toThrow(
      /inherits undefined role/,
    )
    const principal = toPrincipal({ id: 'u9', email: 'x@y.z', createdAt: new Date(0) }, ['viewer'])
    expect(principal).toEqual({ userId: 'u9', roles: ['viewer'] })
    expect(authorizer.hasRole(principal, 'viewer')).toBe(true)
  })

  it('does not let callers corrupt the permission cache by mutating the returned array', () => {
    const granted = authorizer.permissionsFor(['viewer']) as Array<string>
    granted.push('*')
    expect(authorizer.permissionsFor(['viewer'])).not.toContain('*')
    expect(authorizer.can({ userId: 'u5', roles: ['viewer'] }, 'admin:users')).toBe(false)
  })

  it('snapshots role definitions so later caller mutation cannot change grants', () => {
    const permissions = ['notes:read']
    const definitions = { viewer: permissions }
    const snapshot = createAuthorizer(definitions)
    permissions.push('*')
    expect(snapshot.can({ userId: 'u7', roles: ['viewer'] }, 'admin:users')).toBe(false)
    expect(snapshot.permissionsFor(['viewer'])).toEqual(['notes:read'])
  })

  it('does not conflate role sets whose names contain the old join separator', () => {
    expect(authorizer.permissionsFor(['editor', 'viewer'])).toContain('notes:write')
    expect(authorizer.permissionsFor(['editor\nviewer'])).toEqual([])
    expect(authorizer.can({ userId: 'u8', roles: ['editor\nviewer'] }, 'notes:write')).toBe(false)
  })

  it('bounds the permission cache under many distinct role strings', () => {
    for (let i = 0; i < 600; i += 1) {
      expect(authorizer.permissionsFor([`unknown-${i}`])).toEqual([])
    }
    expect(authorizer.permissionsFor(['viewer'])).toEqual(['notes:read'])
    expect(authorizer.can({ userId: 'u9', roles: ['editor'] }, 'notes:write')).toBe(true)
  })

  it('fails closed instead of throwing when a policy callback throws', () => {
    const guarded = createAuthorizer(
      { viewer: ['notes:read'] },
      {
        note: () => {
          throw new Error('buggy policy')
        },
      },
    )
    const principal = { userId: 'u6', roles: ['viewer'] }
    expect(guarded.can(principal, 'notes:read', { type: 'note', ownerId: 'u6' })).toBe(false)
    expect(() =>
      guarded.assertCan(principal, 'notes:read', { type: 'note', ownerId: 'u6' }),
    ).toThrow(ForbiddenError)
  })
})
