import { describe, expect, it } from 'vitest';
import { canEditRole, decideDashboardAccess, parseInviteEmail, resolveRole } from './org-edit';

describe('parseInviteEmail', () => {
  const domains = ['example.com', 'Example.co.uk'];

  it.each(['*@example.com', '  *@Example.COM ', '*@EXAMPLE.com', '*@example.co.uk'])(
    'treats %j as the org-wide share for any of the org domains',
    (raw) => {
      expect(parseInviteEmail(raw, domains)).toEqual({ kind: 'org' });
    },
  );

  it('passes a normal address through trimmed', () => {
    expect(parseInviteEmail('  user@example.com ', domains)).toEqual({ kind: 'user', email: 'user@example.com' });
  });

  it.each([
    '*@gmail.com',
    '*@example.org',
    '*',
    '*@*.example.com',
    'a*@example.com',
    '*@example.com.evil.io',
    '**@example.com',
  ])('rejects the wildcard-ish %j', (raw) => {
    expect(parseInviteEmail(raw, domains)).toEqual({
      kind: 'invalid',
      error: 'Wildcard addresses cannot be invited; share with everyone instead',
    });
  });

  it('accepts no wildcard when the org has no domains', () => {
    expect(parseInviteEmail('*@example.com', []).kind).toBe('invalid');
    expect(parseInviteEmail('user@example.com', [])).toEqual({ kind: 'user', email: 'user@example.com' });
  });

  it.each(['', '   ', undefined, null, 42])('rejects a missing email %j', (raw) => {
    expect(parseInviteEmail(raw, domains)).toEqual({ kind: 'invalid', error: 'Email is required' });
  });
});

describe('resolveRole', () => {
  const base = { ownerId: 'owner', editAccess: 'private' };

  it('gives the owner owner regardless of flags', () => {
    expect(resolveRole({ ...base, editAccess: 'org', memberRole: 'viewer' }, 'owner')).toBe('owner');
  });

  it('lifts a viewer member to editor when the org flag is on', () => {
    expect(resolveRole({ ...base, memberRole: 'viewer' }, 'u')).toBe('viewer');
    expect(resolveRole({ ...base, editAccess: 'org', memberRole: 'viewer' }, 'u')).toBe('editor');
  });

  it('makes a non-member an editor when the org flag is on', () => {
    expect(resolveRole({ ...base, editAccess: 'org' }, 'u')).toBe('editor');
  });

  it('falls back for a non-member when the flag is off', () => {
    expect(resolveRole(base, 'u')).toBeNull();
    expect(resolveRole(base, 'u', 'viewer')).toBe('viewer');
  });

  it('keeps explicit editor membership', () => {
    expect(resolveRole({ ...base, memberRole: 'editor' }, 'u')).toBe('editor');
  });

  it('canEditRole is owner or editor', () => {
    expect([canEditRole('owner'), canEditRole('editor'), canEditRole('viewer'), canEditRole(null)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});

describe('decideDashboardAccess', () => {
  const d = { userId: 'owner', viewAccess: 'private', editAccess: 'private' };

  it('owner can do everything', () => {
    expect(decideDashboardAccess(d, 'owner')).toEqual({ isOwner: true, canEdit: true, canView: true });
  });

  it('private dashboard is closed to others', () => {
    expect(decideDashboardAccess(d, 'u')).toEqual({ isOwner: false, canEdit: false, canView: false });
  });

  it('public dashboard is view-only to others', () => {
    expect(decideDashboardAccess({ ...d, viewAccess: 'public' }, 'u')).toEqual({ isOwner: false, canEdit: false, canView: true });
  });

  it('org flag never extends to a signed-out request', () => {
    expect(decideDashboardAccess({ ...d, editAccess: 'org' }, null)).toEqual({ isOwner: false, canEdit: false, canView: false });
  });

  it('org-editable private dashboard lets others edit and view, but not manage', () => {
    expect(decideDashboardAccess({ ...d, editAccess: 'org' }, 'u')).toEqual({ isOwner: false, canEdit: true, canView: true });
  });

  it('public dashboard is viewable signed out', () => {
    expect(decideDashboardAccess({ ...d, viewAccess: 'public' }, null)).toEqual({ isOwner: false, canEdit: false, canView: true });
  });

  it('org-viewable dashboard is view-only to signed-in users of the org', () => {
    expect(decideDashboardAccess({ ...d, viewAccess: 'org' }, 'u')).toEqual({ isOwner: false, canEdit: false, canView: true });
  });

  // Callers pass null for a signed-out viewer and for one from another org.
  it('org-viewable dashboard stays closed without a user of the org', () => {
    expect(decideDashboardAccess({ ...d, viewAccess: 'org' }, null)).toEqual({ isOwner: false, canEdit: false, canView: false });
  });

  it('org-viewable and org-editable lets others edit', () => {
    expect(decideDashboardAccess({ ...d, viewAccess: 'org', editAccess: 'org' }, 'u')).toEqual({ isOwner: false, canEdit: true, canView: true });
  });

  it('anything but the known values grants nothing', () => {
    expect(decideDashboardAccess({ ...d, viewAccess: 'link', editAccess: 'true' }, 'u')).toEqual({ isOwner: false, canEdit: false, canView: false });
  });
});
