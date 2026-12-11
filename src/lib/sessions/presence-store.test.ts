import { describe, expect, it } from 'vitest';
import { MAX_TABS_PER_USER, PRESENCE_TTL_MS, PresenceStore } from './presence-store';

const S = { orgId: 'org-a', sessionId: 's1' };
const tab = (userId: string, clientId: string, key = S) => ({ ...key, userId, clientId });

describe('PresenceStore', () => {
  it('a heartbeat joins; leaving removes', () => {
    const store = new PresenceStore();
    expect(store.touch(tab('u1', 'c1'), 0)).toBe(true);
    expect(store.viewers(S, 0)).toEqual(['u1']);
    expect(store.leave(tab('u1', 'c1'), 1)).toEqual({ removed: true, changed: true });
    expect(store.viewers(S, 1)).toEqual([]);
  });

  it('reports a change only when the set of viewers changes', () => {
    const store = new PresenceStore();
    store.touch(tab('u1', 'c1'), 0);
    expect(store.touch(tab('u1', 'c1'), 1000)).toBe(false);
    expect(store.touch(tab('u2', 'c2'), 1000)).toBe(true);
    expect(store.leave(tab('u3', 'nope'), 1000)).toEqual({ removed: false, changed: false });
  });

  it('counts several tabs of one user once, until the last leaves', () => {
    const store = new PresenceStore();
    store.touch(tab('u1', 'c1'), 0);
    expect(store.touch(tab('u1', 'c2'), 0)).toBe(false);
    expect(store.viewers(S, 0)).toEqual(['u1']);
    // Removed, though the set of viewers is the same: other replicas must hear it.
    expect(store.leave(tab('u1', 'c1'), 0)).toEqual({ removed: true, changed: false });
    expect(store.viewers(S, 0)).toEqual(['u1']);
    expect(store.leave(tab('u1', 'c2'), 0)).toEqual({ removed: true, changed: true });
  });

  it('a tab that stops heartbeating expires after the TTL', () => {
    const store = new PresenceStore();
    store.touch(tab('u1', 'c1'), 0);
    store.touch(tab('u2', 'c2'), 0);
    store.touch(tab('u2', 'c2'), 20_000);
    expect(store.viewers(S, PRESENCE_TTL_MS - 1)).toEqual(['u1', 'u2']);
    expect(store.viewers(S, PRESENCE_TTL_MS)).toEqual(['u2']);
    expect(store.sweep(PRESENCE_TTL_MS)).toEqual([S]);
    // Nothing else expired: no second report.
    expect(store.sweep(PRESENCE_TTL_MS + 1)).toEqual([]);
  });

  it('a sweep does not report a user whose other tab is still live', () => {
    const store = new PresenceStore(1000);
    store.touch(tab('u1', 'c1'), 0);
    store.touch(tab('u1', 'c2'), 500);
    expect(store.sweep(1000)).toEqual([]);
    expect(store.viewers(S, 1000)).toEqual(['u1']);
  });

  it('a heartbeat after expiry rejoins', () => {
    const store = new PresenceStore(1000);
    store.touch(tab('u1', 'c1'), 0);
    expect(store.touch(tab('u1', 'c1'), 5000)).toBe(true);
  });

  it('keeps orgs and sessions apart', () => {
    const store = new PresenceStore();
    const otherOrg = { orgId: 'org-b', sessionId: 's1' };
    const otherSession = { orgId: 'org-a', sessionId: 's2' };
    store.touch(tab('u1', 'c1'), 0);
    store.touch(tab('u2', 'c2', otherOrg), 0);
    store.touch(tab('u3', 'c3', otherSession), 0);
    expect(store.viewers(S, 0)).toEqual(['u1']);
    expect(store.viewers(otherOrg, 0)).toEqual(['u2']);
    expect(store.viewers(otherSession, 0)).toEqual(['u3']);
    // Leaving with the same client id in another org touches only that org.
    expect(store.leave(tab('u1', 'c1', otherOrg), 0)).toEqual({ removed: false, changed: false });
    expect(store.viewers(S, 0)).toEqual(['u1']);
  });

  it('keeps at most MAX_TABS_PER_USER tabs per user, dropping the stalest', () => {
    const store = new PresenceStore();
    for (let i = 0; i < MAX_TABS_PER_USER + 5; i++) store.touch(tab('u1', `c${i}`), i);
    store.touch(tab('u2', 'other'), 0);
    // The five oldest are gone: leaving them changes nothing and finds nothing.
    for (let i = 0; i < 5; i++) expect(store.leave(tab('u1', `c${i}`), 100)).toEqual({ removed: false, changed: false });
    expect(store.viewers(S, 100)).toEqual(['u1', 'u2']);
    for (let i = 5; i < MAX_TABS_PER_USER + 4; i++) expect(store.leave(tab('u1', `c${i}`), 100)).toEqual({ removed: true, changed: false });
    expect(store.leave(tab('u1', `c${MAX_TABS_PER_USER + 4}`), 100)).toEqual({ removed: true, changed: true });
    // Another user's tab is never evicted for it.
    expect(store.viewers(S, 100)).toEqual(['u2']);
  });

  it("one user can't refresh or remove another user's tab by its client id", () => {
    const store = new PresenceStore(1000);
    store.touch(tab('u1', 'c1'), 0);
    expect(store.leave(tab('u2', 'c1'), 0)).toEqual({ removed: false, changed: false });
    expect(store.viewers(S, 0)).toEqual(['u1']);
    store.touch(tab('u2', 'c1'), 900);
    expect(store.viewers(S, 1000)).toEqual(['u2']);
  });
});
