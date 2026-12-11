import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import * as Y from 'yjs';
import { PaperStructureError } from '@/lib/paper/structure';

/** POST /api/papers/[id]/sync: bytes per user are capped before anything is stored. */

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const USER = { id: '33333333-3333-4333-8333-333333333333', email: 'editor@example.com' };

const h = vi.hoisted(() => ({
  appendUpdate: vi.fn(async () => 7),
  take: vi.fn((_key: string, _bytes: number) => 0),
}));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => USER) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org') }));
vi.mock('@/lib/paper/access', () => ({ loadOwnOrgPaper: vi.fn(async () => ({ paper: { id: PAPER_ID }, access: { canEdit: true } })) }));
vi.mock('@/lib/paper/sync', () => ({ appendUpdate: h.appendUpdate, MAX_UPDATE_BYTES: 2 * 1024 * 1024, PaperTooLargeError: class extends Error {} }));
vi.mock('@/lib/paper/sync-rate', () => ({ syncBytes: { take: h.take } }));

const { POST } = await import('./route');

function update(): Uint8Array {
  const doc = new Y.Doc();
  doc.getText('t').insert(0, 'hello');
  return Y.encodeStateAsUpdate(doc);
}

function post(body: Uint8Array) {
  return POST(new NextRequest(`https://q.example/api/papers/${PAPER_ID}/sync?clientId=tab-1`, { method: 'POST', body: body as BodyInit }), { params: Promise.resolve({ id: PAPER_ID }) });
}

beforeEach(() => {
  h.appendUpdate.mockClear();
  h.take.mockReset();
  h.take.mockReturnValue(0);
});

describe('POST /api/papers/[id]/sync', () => {
  it('413s a document past its structural budget, so the provider stops retrying', async () => {
    h.appendUpdate.mockRejectedValueOnce(new PaperStructureError());
    const res = await post(update());
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: new PaperStructureError().message });
  });

  it("counts the update's bytes against the user, then stores it", async () => {
    const body = update();
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ seq: 7 });
    expect(h.take).toHaveBeenCalledWith(USER.id, body.length);
  });

  it("400s an update setting what the editor can't draw, storing nothing", async () => {
    const doc = new Y.Doc();
    const code = new Y.XmlElement('codeBlock');
    doc.getXmlFragment('default').insert(0, [code]);
    code.setAttribute('language', 5 as unknown as string);
    const res = await post(Y.encodeStateAsUpdate(doc));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Refused: a code block language must be text' });
    expect(h.appendUpdate).not.toHaveBeenCalled();
  });

  it.each(['textStyle', 'highlight'])('400s an unsafe %s color without storing it', async (type) => {
    const doc = new Y.Doc();
    const text = new Y.XmlText();
    doc.getXmlFragment('default').insert(0, [text]);
    text.insert(0, 'Color', { [type]: { color: 'url(https://example.com/color)' } });
    const res = await post(Y.encodeStateAsUpdate(doc));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Refused: text color must be a safe CSS value' });
    expect(h.appendUpdate).not.toHaveBeenCalled();
    doc.destroy();
  });

  it('429s with Retry-After past the budget, storing nothing', async () => {
    h.take.mockReturnValue(12_345);
    const res = await post(update());
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('13');
    expect(h.appendUpdate).not.toHaveBeenCalled();
  });
});
