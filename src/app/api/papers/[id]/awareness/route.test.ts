import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { colorOf } from '@/lib/paper/colors';

/** POST /api/papers/[id]/awareness: what's relayed names the signed-in sender, whatever the update says. */

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const USER = { id: '33333333-3333-4333-8333-333333333333', email: 'viewer@example.com' };
const OTHER = { id: '77777777-7777-4777-8777-777777777777', email: 'mallory@example.com' };
let sessionUser = USER;

const notifyPaper = vi.fn(async (_event: { awareness?: string }) => {});
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => sessionUser) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org') }));
vi.mock('@/lib/paper/access', () => ({ loadOwnOrgPaper: vi.fn(async () => ({ paper: { id: PAPER_ID }, access: { canComment: true, canEdit: false } })) }));
vi.mock('@/lib/paper/sync', () => ({ notifyPaper: (event: { awareness?: string }) => notifyPaper(event) }));

const { POST } = await import('./route');

function post(update: Uint8Array | string) {
  const body = { clientId: 'tab-1', update: typeof update === 'string' ? update : Buffer.from(update).toString('base64') };
  return POST(new NextRequest(`https://q.example/api/papers/${PAPER_ID}/awareness`, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: PAPER_ID }) });
}

/** A reader's view after applying what was relayed. */
function received(): Awareness {
  const reader = new Awareness(new Y.Doc());
  applyAwarenessUpdate(reader, Buffer.from(notifyPaper.mock.calls.at(-1)![0].awareness!, 'base64'), 'remote');
  return reader;
}

beforeEach(() => {
  notifyPaper.mockClear();
  sessionUser = USER;
});

describe('POST /api/papers/[id]/awareness', () => {
  it("relays the session user's id and email, not a colleague's or the agent's", async () => {
    const tab = new Awareness(new Y.Doc());
    tab.setLocalState({ user: { id: 'boss', email: 'ceo@example.com', name: 'CEO', color: '#000', agent: true, status: 'Reviewing' }, cursor: { anchor: 3, head: 9 } });
    const res = await post(encodeAwarenessUpdate(tab, [tab.clientID]));
    expect(res.status).toBe(200);
    const reader = received();
    expect(reader.getStates().get(tab.clientID)).toEqual({
      user: { id: USER.id, email: USER.email, name: 'viewer', color: colorOf(USER.id) },
      cursor: { anchor: 3, head: 9 },
    });
    reader.destroy();
    tab.destroy();
  });

  it('relays a tab leaving', async () => {
    const tab = new Awareness(new Y.Doc());
    tab.setLocalState({ user: { id: USER.id }, cursor: null });
    await post(encodeAwarenessUpdate(tab, [tab.clientID]));
    const reader = received();
    tab.setLocalState(null);
    await post(encodeAwarenessUpdate(tab, [tab.clientID]));
    applyAwarenessUpdate(reader, Buffer.from(notifyPaper.mock.calls.at(-1)![0].awareness!, 'base64'), 'remote');
    expect(reader.getStates().has(tab.clientID)).toBe(false);
    reader.destroy();
    tab.destroy();
  });

  it("drops another user's update for a tab's awareness client, whatever its clock", async () => {
    const tab = new Awareness(new Y.Doc());
    tab.setLocalState({ user: { id: USER.id }, cursor: { anchor: 3, head: 9 } });
    await post(encodeAwarenessUpdate(tab, [tab.clientID]));
    const reader = received();
    // Another user replays the tab's client id with a higher clock: to move its cursor, then to remove it.
    sessionUser = OTHER;
    const forged = new Awareness(new Y.Doc());
    forged.clientID = tab.clientID;
    for (let i = 0; i < 5; i++) forged.setLocalState({ cursor: { anchor: 0, head: 1 }, i });
    expect((await post(encodeAwarenessUpdate(forged, [tab.clientID]))).status).toBe(400);
    forged.setLocalState(null);
    expect((await post(encodeAwarenessUpdate(forged, [tab.clientID]))).status).toBe(400);
    expect(notifyPaper).toHaveBeenCalledTimes(1);
    // The owner keeps sending.
    sessionUser = USER;
    tab.setLocalState({ user: { id: USER.id }, cursor: { anchor: 4, head: 4 } });
    expect((await post(encodeAwarenessUpdate(tab, [tab.clientID]))).status).toBe(200);
    applyAwarenessUpdate(reader, Buffer.from(notifyPaper.mock.calls.at(-1)![0].awareness!, 'base64'), 'remote');
    expect(reader.getStates().get(tab.clientID)).toMatchObject({ user: { id: USER.id }, cursor: { anchor: 4, head: 4 } });
    for (const a of [reader, tab, forged]) a.destroy();
  });

  it("400s an update holding more than its own tab's client", async () => {
    const mine = new Awareness(new Y.Doc());
    const theirs = new Awareness(new Y.Doc());
    mine.setLocalState({ cursor: null });
    theirs.setLocalState({ cursor: null });
    applyAwarenessUpdate(mine, encodeAwarenessUpdate(theirs, [theirs.clientID]), 'remote');
    expect((await post(encodeAwarenessUpdate(mine, [mine.clientID, theirs.clientID]))).status).toBe(400);
    expect(notifyPaper).not.toHaveBeenCalled();
    mine.destroy();
    theirs.destroy();
  });

  it("400s what isn't an awareness update", async () => {
    expect((await post('////')).status).toBe(400);
    expect(notifyPaper).not.toHaveBeenCalled();
  });
});
