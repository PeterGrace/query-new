import { describe, it, expect } from 'vitest';
import { decideDeckAccess, canEdit, canView, canManage } from './access-core';

const base = { ownerId: 'owner-1', visibility: 'private' as const, shareRole: null, userId: 'other' };

describe('decideDeckAccess', () => {
  it('owner always wins', () => {
    expect(decideDeckAccess({ ...base, userId: 'owner-1', visibility: 'org' })).toBe('owner');
  });
  it('private + no share + not owner = none', () => {
    expect(decideDeckAccess(base)).toBe('none');
  });
  it('explicit editor share on a private deck = editor', () => {
    expect(decideDeckAccess({ ...base, shareRole: 'editor' })).toBe('editor');
  });
  it('org visibility gives authenticated non-share user viewer', () => {
    expect(decideDeckAccess({ ...base, visibility: 'org' })).toBe('viewer');
  });
  it('org visibility gives unauthenticated user none', () => {
    expect(decideDeckAccess({ ...base, visibility: 'org', userId: null })).toBe('none');
  });
  it('unauthenticated user resolves to none regardless of visibility', () => {
    expect(decideDeckAccess({ ...base, visibility: 'private', userId: null })).toBe('none');
  });
  it('share role is the max with the visibility floor', () => {
    expect(decideDeckAccess({ ...base, visibility: 'org', shareRole: 'editor' })).toBe('editor');
  });
});

describe('capability helpers', () => {
  it('canView is true for viewer and up', () => {
    expect((['viewer', 'editor', 'owner'] as const).every(canView)).toBe(true);
    expect(canView('none')).toBe(false);
  });
  it('canEdit is true for editor and owner only', () => {
    expect(canEdit('editor')).toBe(true);
    expect(canEdit('owner')).toBe(true);
    expect(canEdit('viewer')).toBe(false);
  });
  it('canManage is owner only', () => {
    expect(canManage('owner')).toBe(true);
    expect(canManage('editor')).toBe(false);
  });
});
