import { describe, expect, it } from 'vitest';
import {
  applyDashboardIsPublic,
  dashboardIsPublic,
  editAccessFromOrgCanEdit,
  orgCanEdit,
  sessionIsPublic,
} from './visibility';

// The same mapping as the 0068 backfill and sync triggers, which older builds
// writing only the booleans rely on.
describe('legacy flag mapping', () => {
  it("a session's is_public is view 'org'", () => {
    expect([sessionIsPublic('org'), sessionIsPublic('private')]).toEqual([true, false]);
  });

  it("a dashboard's is_public is view 'public', not 'org'", () => {
    expect([dashboardIsPublic('public'), dashboardIsPublic('org'), dashboardIsPublic('private')]).toEqual([true, false, false]);
  });

  it("org_can_edit is edit 'org', both ways", () => {
    expect([orgCanEdit('org'), orgCanEdit('private')]).toEqual([true, false]);
    expect([editAccessFromOrgCanEdit(true), editAccessFromOrgCanEdit(false)]).toEqual(['org', 'private']);
  });
});

describe('applyDashboardIsPublic', () => {
  it.each([
    ['private', true, 'public'],
    ['org', true, 'public'],
    ['public', true, 'public'],
    ['public', false, 'private'],
    // An 'org' dashboard's is_public is already false: unsetting it changes nothing.
    ['org', false, 'org'],
    ['private', false, 'private'],
  ] as const)('%s with is_public %s → %s', (current, isPublic, next) => {
    expect(applyDashboardIsPublic(current, isPublic)).toBe(next);
  });
});
