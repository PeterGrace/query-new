import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Two replicas, each with its own PresenceStore (a fresh copy of the module),
 * wired through a fake NOTIFY bus that delivers every broadcast to every
 * replica, the sender included, as Postgres does.
 */

const bus = vi.hoisted(() => ({
  subscribers: [] as ((payload: string) => void)[],
  sent: [] as unknown[],
}));
vi.mock('@/lib/db/pg-notify', () => ({
  SESSION_PRESENCE_CHANNEL: 'session_presence',
  keepListening: () => {},
  subscribeToSessionPresence: (cb: (payload: string) => void) => {
    bus.subscribers.push(cb);
    return () => {};
  },
}));
vi.mock('@/lib/db', () => ({
  getPool: () => ({
    connect: async () => ({
      query: async (_sql: string, params: unknown[]) => {
        bus.sent.push(JSON.parse(params[1] as string));
        for (const deliver of bus.subscribers) deliver(params[1] as string);
      },
      release: () => {},
    }),
  }),
  // Every id the store still lists resolves to a profile.
  db: { select: () => ({ from: () => ({ where: async () => [{ id: 'u1', email: 'u1@example.com' }] }) }) },
}));

const loadReplica = async () => {
  vi.resetModules();
  return import('./presence');
};

const S = { orgId: 'org-a', sessionId: 's1' };
const T1 = { ...S, userId: 'u1', clientId: 't1' };
const T2 = { ...S, userId: 'u1', clientId: 't2' };

beforeEach(() => {
  bus.subscribers.length = 0;
  bus.sent.length = 0;
});

describe('session presence across replicas', () => {
  it('a user who closes both of two tabs on one replica leaves the other replica too', async () => {
    const a = await loadReplica();
    const b = await loadReplica();
    // Another viewer's stream on B: B is listening.
    const nudged = vi.fn();
    b.onPresenceChange(S, nudged);
    await a.recordPresence(T1);
    await a.recordPresence(T2);
    expect(await b.listViewers(S, 'u2')).toEqual([{ id: 'u1', email: 'u1@example.com' }]);

    // T1 closes while T2 is open: who is viewing doesn't change, but B must still drop T1.
    await a.removePresence(T1);
    await a.removePresence(T2);
    expect(await a.listViewers(S, 'u2')).toEqual([]);
    expect(await b.listViewers(S, 'u2')).toEqual([]);
    // Joined, then left: B's streams heard both.
    expect(nudged).toHaveBeenCalledTimes(2);
  });

  it('still sends nothing for a tab no replica holds', async () => {
    const a = await loadReplica();
    (await loadReplica()).onPresenceChange(S, () => {});
    await a.recordPresence(T1);
    bus.sent.length = 0;
    await a.removePresence({ ...T1, clientId: 'made-up' });
    await a.removePresence({ ...T1, userId: 'u2' });
    expect(bus.sent).toEqual([]);
  });
});
