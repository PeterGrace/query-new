import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The cross-replica glue around PresenceStore: what a replica hears on the
 * presence channel counts as much as what it records itself, and a change
 * nudges only that session's listeners. LISTEN, NOTIFY and the profiles read
 * are stubbed.
 */

const notify = vi.hoisted(() => ({
  onPayload: null as null | ((payload: string) => void),
  sent: [] as unknown[],
  keepListening: vi.fn(),
}));
vi.mock('@/lib/db/pg-notify', () => ({
  SESSION_PRESENCE_CHANNEL: 'session_presence',
  keepListening: notify.keepListening,
  subscribeToSessionPresence: (cb: (payload: string) => void) => {
    notify.onPayload = cb;
    return () => {};
  },
}));
const profileRows = vi.hoisted(() => ({ current: [] as { id: string; email: string | null }[] }));
vi.mock('@/lib/db', () => ({
  getPool: () => ({
    connect: async () => ({
      query: async (_sql: string, params: unknown[]) => void notify.sent.push(JSON.parse(params[1] as string)),
      release: () => {},
    }),
  }),
  db: {
    select: () => ({ from: () => ({ where: async () => profileRows.current }) }),
  },
}));

const { recordPresence, removePresence, listViewers, onPresenceChange } = await import('./presence');

const S = { orgId: 'org-a', sessionId: 's1' };
const remote = (op: 'beat' | 'leave', userId: string, clientId: string, key = S) =>
  notify.onPayload!(JSON.stringify({ op, ...key, userId, clientId }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  notify.sent.length = 0;
  profileRows.current = [];
});

afterEach(async () => {
  for (const u of ['me', 'u2', 'u3']) {
    for (const c of ['c1', 'c2', 'c3']) {
      await removePresence({ ...S, userId: u, clientId: c });
    }
  }
  vi.useRealTimers();
});

describe('session presence', () => {
  it('broadcasts a heartbeat and a leave for other replicas', async () => {
    await recordPresence({ ...S, userId: 'me', clientId: 'c1' });
    await removePresence({ ...S, userId: 'me', clientId: 'c1' });
    expect(notify.sent).toEqual([
      { op: 'beat', ...S, userId: 'me', clientId: 'c1' },
      { op: 'leave', ...S, userId: 'me', clientId: 'c1' },
    ]);
  });

  it('does not broadcast a leave that changed nothing here', async () => {
    await removePresence({ ...S, userId: 'me', clientId: 'never-beat' });
    await recordPresence({ ...S, userId: 'me', clientId: 'c1' });
    notify.sent.length = 0;
    // Another user's client id is not theirs to remove either.
    await removePresence({ ...S, userId: 'u2', clientId: 'c1' });
    expect(notify.sent).toEqual([]);
  });

  it('asks for the LISTEN connection on every beat, so a failed reconnect heals', async () => {
    await recordPresence({ ...S, userId: 'me', clientId: 'c1' });
    notify.keepListening.mockClear();
    await recordPresence({ ...S, userId: 'me', clientId: 'c1' });
    await recordPresence({ ...S, userId: 'me', clientId: 'c1' });
    expect(notify.keepListening).toHaveBeenCalledTimes(2);
  });

  it("counts other replicas' heartbeats, and leaves out the caller", async () => {
    await recordPresence({ ...S, userId: 'me', clientId: 'c1' });
    remote('beat', 'u2', 'c2');
    profileRows.current = [{ id: 'u2', email: 'u2@example.com' }];
    expect(await listViewers(S, 'me')).toEqual([{ id: 'u2', email: 'u2@example.com' }]);

    remote('leave', 'u2', 'c2');
    expect(await listViewers(S, 'me')).toEqual([]);
  });

  it('nudges listeners of that session only, and only when who is viewing changes', async () => {
    const mine = vi.fn();
    const otherOrg = vi.fn();
    const stopMine = onPresenceChange(S, mine);
    const stopOther = onPresenceChange({ orgId: 'org-b', sessionId: 's1' }, otherOrg);

    remote('beat', 'u2', 'c2');
    remote('beat', 'u2', 'c2');
    remote('beat', 'u2', 'c3');
    expect(mine).toHaveBeenCalledTimes(1);
    remote('leave', 'u2', 'c2');
    remote('leave', 'u2', 'c3');
    expect(mine).toHaveBeenCalledTimes(2);
    expect(otherOrg).not.toHaveBeenCalled();

    stopMine();
    remote('beat', 'u3', 'c3');
    expect(mine).toHaveBeenCalledTimes(2);
    stopOther();
  });

  it('ignores a malformed message', async () => {
    const cb = vi.fn();
    const stop = onPresenceChange(S, cb);
    notify.onPayload!('not json');
    notify.onPayload!(JSON.stringify({ op: 'beat', orgId: 'org-a', sessionId: 's1' }));
    expect(cb).not.toHaveBeenCalled();
    stop();
  });

  it('drops users whose profile is gone, disabled or removed (the read filters them)', async () => {
    remote('beat', 'u2', 'c2');
    remote('beat', 'u3', 'c3');
    profileRows.current = [{ id: 'u3', email: 'u3@example.com' }];
    expect(await listViewers(S, 'me')).toEqual([{ id: 'u3', email: 'u3@example.com' }]);
  });
});
