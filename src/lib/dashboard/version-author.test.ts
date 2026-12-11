import { describe, expect, it } from 'vitest';
import { versionAuthorLabel } from './version-author';

describe('versionAuthorLabel', () => {
  it('names a version the viewer saved "You"', () => {
    expect(versionAuthorLabel({ author_kind: 'user', author_email: 'me@example.com', author_is_viewer: true })).toBe('You');
  });

  it('names a version another user saved by their email name', () => {
    expect(versionAuthorLabel({ author_kind: 'user', author_email: 'sam@example.com', author_is_viewer: false })).toBe('sam');
  });

  it('names a user version whose author profile is gone "Someone"', () => {
    expect(versionAuthorLabel({ author_kind: 'user', author_email: null, author_is_viewer: false })).toBe('Someone');
  });

  it('names an agent version "Agent", even one the viewer triggered', () => {
    expect(versionAuthorLabel({ author_kind: 'agent', author_email: 'me@example.com', author_is_viewer: true })).toBe('Agent');
  });

  it('names the baseline version "Baseline"', () => {
    expect(versionAuthorLabel({ author_kind: 'baseline', author_email: null, author_is_viewer: false })).toBe('Baseline');
  });
});
