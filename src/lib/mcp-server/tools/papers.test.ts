import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ResolvedToken } from '../tokens';
import type { PaperEditOp } from '@/lib/paper/edit';

/** The MCP paper tools' error path and their title and sharing path. */

vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('@/lib/db/org-context', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/db/org-context')>()), runWithOrg: (_org: string, fn: () => unknown) => fn() }));
vi.mock('../rate-limit', () => ({ admitMcpCall: vi.fn(async () => ({ allowed: true, auditId: 'audit1' })) }));
const settleInvocation = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../audit', () => ({ recordInvocation: vi.fn(async () => {}), settleInvocation }));
const recordAuditEventBestEffort = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/audit', () => ({ recordAuditEventBestEffort }));
const executeListPapers = vi.hoisted(() => vi.fn());
const executeInsertPaperBlock = vi.hoisted(() => vi.fn());
const executeEditPaper = vi.hoisted(() => vi.fn());
const executeCommentOnPaper = vi.hoisted(() => vi.fn());
// preparePaperBlock is the real one: create_paper checks blocks with it before anything is written.
vi.mock('@/lib/agent/tools/paper', async (importOriginal) => ({
  preparePaperBlock: (await importOriginal<typeof import('@/lib/agent/tools/paper')>()).preparePaperBlock,
  executeListPapers,
  executeReadPaper: vi.fn(),
  executeEditPaper,
  executeInsertPaperBlock,
  executeCommentOnPaper,
}));
const listRunConnections = vi.hoisted(() => vi.fn());
vi.mock('@/lib/warehouse/run-connections', () => ({ listRunConnections }));
const loadOwnOrgPaper = vi.hoisted(() => vi.fn());
vi.mock('@/lib/paper/access', () => ({ loadOwnOrgPaper }));
const updatePaperMeta = vi.hoisted(() => vi.fn());
vi.mock('@/lib/paper/sharing', () => ({ updatePaperMeta }));
const createPaper = vi.hoisted(() => vi.fn());
vi.mock('@/lib/paper/service', () => ({ createPaper, paperUrl: (base: string, id: string) => `${base}/paper/${id}` }));

const loadSessionArtifacts = vi.hoisted(() => vi.fn());
vi.mock('./session-artifacts', () => ({ loadSessionArtifacts, MAX_SESSION_RUNS: 200 }));
/** loadSessionArtifacts' answer for these rows: their metadata, and their data through loadData. */
const sessionResult = <T extends { id: string; data: unknown }>(artifacts: T[], olderRunsLeftOut = false) => {
  const data = new Map(artifacts.map((a) => [a.id, a.data]));
  return {
    artifacts: artifacts.map(({ data: _data, ...meta }) => meta),
    olderRunsLeftOut,
    loadData: vi.fn(async (ids: string[]) => new Map(ids.filter((id) => data.has(id)).map((id) => [id, data.get(id)]))),
  };
};
const setPaperLabelsByName = vi.hoisted(() => vi.fn());
vi.mock('@/lib/paper/labels', () => ({ setPaperLabelsByName }));
const notifyPaper = vi.hoisted(() => vi.fn(async () => {}));
const readPaperState = vi.hoisted(() => vi.fn());
const appendUpdate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/paper/sync', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/paper/sync')>()), notifyPaper, readPaperState, appendUpdate }));

const { registerPaperTools } = await import('./papers');
const { PaperTooLargeError } = await import('@/lib/paper/sync');

const AUTH: ResolvedToken = { tokenId: 't1', userId: 'u1', email: 'u@acme.com', orgId: 'org1' };
const PAPER_ID = '11111111-1111-4111-8111-111111111111';

type Registered = { config: { inputSchema: Record<string, { safeParse: (v: unknown) => { success: boolean } }> }; cb: (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }> };
const registered: Record<string, Registered> = {};
registerPaperTools({ registerTool: (name: string, config: Registered['config'], cb: Registered['cb']) => { registered[name] = { config, cb }; } } as unknown as McpServer, AUTH, 'https://q.test', { ip: null, userAgent: null });

beforeEach(() => {
  settleInvocation.mockClear();
  executeInsertPaperBlock.mockReset().mockResolvedValue({ result: { ok: true, blockIds: ['b1'] } });
  executeEditPaper.mockReset();
  readPaperState.mockReset();
  appendUpdate.mockReset();
  listRunConnections.mockReset();
  createPaper.mockReset().mockResolvedValue({ id: PAPER_ID, title: 'T', viewAccess: 'private' });
  setPaperLabelsByName.mockReset().mockResolvedValue({ labels: [{ id: 'l1', name: 'Board' }] });
  notifyPaper.mockClear();
  updatePaperMeta.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('guarded', () => {
  it("answers an unexpected error generically, keeping the driver's message in the log and audit", async () => {
    executeListPapers.mockRejectedValueOnce(new Error('relation "app.papers" violates constraint "papers_pkey"'));
    const res = await registered.list_papers.cb({});
    expect(res).toEqual({ content: [{ type: 'text', text: 'list_papers failed unexpectedly. Try again shortly.' }], isError: true });
    expect(settleInvocation).toHaveBeenCalledWith('audit1', 'org1', expect.objectContaining({ outcome: 'error', errorMessage: expect.stringContaining('papers_pkey') }));
  });

  it("passes a paper's size limit through: it's written for people", async () => {
    executeListPapers.mockRejectedValueOnce(new PaperTooLargeError());
    const res = await registered.list_papers.cb({});
    expect(res.content[0].text).toBe(new PaperTooLargeError().message);
  });
});

describe('list_connections', () => {
  it('is a read-only, idempotent, closed-world tool that takes no arguments', () => {
    expect(registered.list_connections.config).toMatchObject({ annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false } });
    expect(Object.keys(registered.list_connections.config.inputSchema)).toEqual([]);
  });

  it("reads the token's org connections through guarded, and audits the call", async () => {
    listRunConnections.mockResolvedValue([]);
    await registered.list_connections.cb({});
    expect(listRunConnections).toHaveBeenCalledWith('org1');
    expect(settleInvocation).toHaveBeenCalledWith('audit1', 'org1', expect.objectContaining({ outcome: 'success' }));
  });
});

describe('blocks: connection', () => {
  const conn = (id: string, isDefault = false) => ({ id, label: id, type: 'snowflake' as const, dialect: 'snowflake' as const, default: isDefault, scope: [] });
  const chart = { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' };

  it("passes the block's connection and the org's connections to insert_paper_block", async () => {
    listRunConnections.mockResolvedValue([conn('warehouse', true), conn('finance')]);
    const res = await registered.create_paper.cb({ title: 'T', blocks: [{ kind: 'chart', chart, sql: 'SELECT 1', connection: 'finance' }] });
    expect(JSON.parse(res.content[0].text).blocks_added).toBe(1);
    expect(listRunConnections).toHaveBeenCalledWith('org1');
    const [input, ctx] = executeInsertPaperBlock.mock.calls[0];
    expect(input).toMatchObject({ sql: 'SELECT 1', connection: 'finance' });
    expect(ctx).toMatchObject({ connectionId: 'warehouse', connections: { list: [{ id: 'warehouse' }, { id: 'finance' }], multi: true } });
  });

  it("refuses a connection the org doesn't have, even with one", async () => {
    listRunConnections.mockResolvedValue([conn('warehouse', true)]);
    const res = await registered.create_paper.cb({ title: 'T', blocks: [{ kind: 'chart', chart, sql: 'SELECT 1', connection: 'other_org_b' }] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('blocks[0].connection: no connection "other_org_b". Use one of: warehouse');
    expect(createPaper).not.toHaveBeenCalled();
    expect(executeInsertPaperBlock).not.toHaveBeenCalled();
  });

  it("refuses SQL blocks when the org's connections can't be read, creating nothing", async () => {
    listRunConnections.mockRejectedValue(new Error('bad config'));
    const res = await registered.create_paper.cb({ title: 'T', blocks: [{ kind: 'chart', chart }, { kind: 'chart', chart, sql: 'SELECT 1' }] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/^blocks\[1\]\.connection: the org's connections could not be read/m);
    expect(createPaper).not.toHaveBeenCalled();
    expect(executeInsertPaperBlock).not.toHaveBeenCalled();
  });

  it("doesn't read the connections without SQL", async () => {
    await registered.create_paper.cb({ title: 'T', blocks: [{ kind: 'chart', chart }] });
    expect(listRunConnections).not.toHaveBeenCalled();
  });
});

describe('blocks: schema', () => {
  const tile = { label: 'MRR', value: 120_000, format: 'currency', delta: { value: 4.2, unit: 'percent', label: 'vs Sep' } };
  const chart = { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' };

  it('refuses every bad block, by path, before creating the paper', async () => {
    const res = await registered.create_paper.cb({
      title: 'T',
      blocks: [{ kind: 'chart', chart }, { kind: 'story', story: { kind: 'kpis', tiles: [{ ...tile, delta: '+4%' }] } }, { kind: 'story', story: { kind: 'table', table: { data: [{ a: 1 }], columns: [{ key: 'b' }] } } }],
    });
    expect(res.isError).toBe(true);
    const lines = res.content[0].text.split('\n');
    expect(lines).toContainEqual(expect.stringMatching(/^blocks\[1\]\.story\.tiles\[0\]\.delta: .*expected object, received string/));
    // executeRenderBlock's own checks run too.
    expect(lines).toContainEqual('blocks[2].story: column "b" is not in the data (columns: a).');
    expect(lines.some((l) => l.startsWith('blocks[0]'))).toBe(false);
    expect(createPaper).not.toHaveBeenCalled();
    expect(executeInsertPaperBlock).not.toHaveBeenCalled();
  });

  it('adds a kpis tile with a delta object', async () => {
    const res = await registered.create_paper.cb({ title: 'T', blocks: [{ kind: 'story', story: { kind: 'kpis', tiles: [tile] } }] });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(res.content[0].text).blocks_added).toBe(1);
    expect(executeInsertPaperBlock.mock.calls[0][0]).toMatchObject({ kind: 'story', story: { kind: 'kpis', tiles: [tile] } });
  });

  it("takes chart only with kind chart and story only with kind story, content's in their full shape", () => {
    const { blocks, content } = registered.create_paper.config.inputSchema;
    for (const schema of [blocks, content]) {
      expect(schema.safeParse([{ kind: 'chart', chart }]).success).toBe(true);
      expect(schema.safeParse([{ kind: 'story', chart }]).success).toBe(false);
      expect(schema.safeParse([{ kind: 'image', asset_id: 'a1' }]).success).toBe(false);
    }
    expect(content.safeParse([{ kind: 'story', story: { kind: 'kpis', tiles: [{ ...tile, delta: '+4%' }] } }]).success).toBe(false);
  });

  it("checks a block's payload even when its connection is refused, reporting both", async () => {
    listRunConnections.mockResolvedValue([{ id: 'warehouse', label: 'warehouse', type: 'snowflake', dialect: 'snowflake', default: true, scope: [] }]);
    const res = await registered.create_paper.cb({ title: 'T', blocks: [{ kind: 'story', story: { kind: 'kpis', tiles: [{ ...tile, delta: '+4%' }] }, sql: 'SELECT 1', connection: 'nope' }] });
    const lines = res.content[0].text.split('\n');
    expect(lines).toContainEqual(expect.stringMatching(/^blocks\[0\]\.connection: no connection "nope"/));
    expect(lines).toContainEqual(expect.stringMatching(/^blocks\[0\]\.story\.tiles\[0\]\.delta: /));
    expect(createPaper).not.toHaveBeenCalled();
  });

  it("doesn't take an anchor in create_paper: a new paper's blocks go in order", () => {
    const blocks = registered.create_paper.config.inputSchema.blocks as unknown as { parse: (v: unknown) => Record<string, unknown>[] };
    expect(blocks.parse([{ kind: 'chart', chart, after_block_id: 'b0' }])[0]).not.toHaveProperty('after_block_id');
  });

  it('changes nothing in edit_paper when a block is bad', async () => {
    loadOwnOrgPaper.mockResolvedValueOnce({ paper: { id: PAPER_ID }, access: { canEdit: true, canManage: true } });
    updatePaperMeta.mockClear();
    const res = await registered.edit_paper.cb({ paper_id: PAPER_ID, title: 'Q3', blocks: [{ kind: 'chart', chart }, { kind: 'chart', chart: { ...chart, chart_type: 'donut' } }] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/^blocks\[1\]\.chart\.chart_type: /m);
    expect(updatePaperMeta).not.toHaveBeenCalled();
    expect(executeInsertPaperBlock).not.toHaveBeenCalled();
  });

  it('neither renames nor relabels in edit_paper when a block is bad', async () => {
    loadOwnOrgPaper.mockResolvedValueOnce({ paper: { id: PAPER_ID }, access: { canEdit: true, canManage: true } });
    updatePaperMeta.mockClear();
    setPaperLabelsByName.mockClear();
    const res = await registered.edit_paper.cb({ paper_id: PAPER_ID, title: 'Q3', labels: ['finance'], blocks: [{ kind: 'story', story: { kind: 'kpis', tiles: [{ ...tile, delta: '+4%' }] } }] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/^blocks\[0\]\.story\.tiles\[0\]\.delta: /m);
    expect(setPaperLabelsByName).not.toHaveBeenCalled();
    expect(updatePaperMeta).not.toHaveBeenCalled();
  });

  it("refuses an after_block_id the paper doesn't have, or one this call deletes, before changing anything", async () => {
    const { jsonToUpdate } = await import('@/lib/paper/ydoc');
    const update = jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Hi' }] }] });
    readPaperState.mockResolvedValue({ update, seq: 0, stateSeq: 0 });
    const loaded = { paper: { id: PAPER_ID, orgId: 'org1' }, access: { canEdit: true, canManage: true } };
    loadOwnOrgPaper.mockResolvedValue(loaded);
    updatePaperMeta.mockClear();
    executeEditPaper.mockClear();

    const unknown = await registered.edit_paper.cb({ paper_id: PAPER_ID, title: 'Q3', blocks: [{ kind: 'chart', chart }, { kind: 'chart', chart, after_block_id: 'nope' }] });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toMatch(/^blocks\[1\]\.after_block_id: no block "nope" in this paper/m);
    expect(readPaperState).toHaveBeenCalledWith(PAPER_ID, 'org1');

    const deleted = await registered.edit_paper.cb({ paper_id: PAPER_ID, edits: [{ op: 'delete', block_id: 'p1' }], blocks: [{ kind: 'chart', chart, after_block_id: 'p1' }] });
    expect(deleted.content[0].text).toMatch(/^blocks\[0\]\.after_block_id: no block "p1"/m);
    expect(updatePaperMeta).not.toHaveBeenCalled();
    expect(executeEditPaper).not.toHaveBeenCalled();
    expect(executeInsertPaperBlock).not.toHaveBeenCalled();

    executeEditPaper.mockResolvedValueOnce({ results: [] });
    const ok = await registered.edit_paper.cb({ paper_id: PAPER_ID, edits: [{ op: 'delete', block_id: 'p1', find: 'Hi' }], blocks: [{ kind: 'chart', chart, after_block_id: 'p1' }] });
    expect(ok.isError).toBeFalsy();
    expect(executeInsertPaperBlock.mock.calls[0][0]).toMatchObject({ after_block_id: 'p1' });
    loadOwnOrgPaper.mockReset();
  });
});

describe('create_paper: content', () => {
  const chart = { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' };
  const kpis = { kind: 'kpis', tiles: [{ label: 'MRR', value: 120_000, format: 'currency' }] };

  /**
   * The paper as a real Yjs state: built as createPaper builds it, changed by
   * edit.ts's own inserts (only the database and the artifact row are left
   * out), so the walk's anchors meet the real placement rules, the editors'
   * trailing empty paragraph included. Returns the paper's outline.
   */
  async function realPaper() {
    const Y = await import('yjs');
    const { initialState } = await import('@/lib/paper/sync');
    const { markdownToBlocks } = await import('@/lib/paper/markdown');
    const { applyPaperEdits, dataBlockNode, insertPaperNode } = await import('@/lib/paper/edit');
    const { docFromUpdate, docToJSON } = await import('@/lib/paper/ydoc');
    let state: Uint8Array = new Uint8Array();
    createPaper.mockImplementation(async (input: { markdown?: string }) => {
      state = initialState({ type: 'doc', content: input.markdown ? markdownToBlocks(input.markdown) : [{ type: 'paragraph' }] });
      return { id: PAPER_ID, title: 'T', viewAccess: 'private' };
    });
    readPaperState.mockImplementation(async () => ({ update: state, seq: 0, stateSeq: 0 }));
    appendUpdate.mockImplementation(async ({ update }: { update: Uint8Array }) => {
      state = Y.mergeUpdates([state, update]);
      return 1;
    });
    const edit = { paperId: PAPER_ID, orgId: 'org1', mode: 'direct' as const, author: 'u@acme.com', clientId: 'test' };
    executeEditPaper.mockImplementation(async (input: { edits: PaperEditOp[] }) => ({ mode: 'direct', results: await applyPaperEdits(edit, input.edits) }));
    executeInsertPaperBlock.mockImplementation(async (input: { kind: 'chart' | 'story'; after_block_id?: string; position?: 'start' | 'end' }) => ({
      result: await insertPaperNode(edit, { node: dataBlockNode({ kind: input.kind, payload: {} as never, title: input.kind }), after_block_id: input.after_block_id, position: input.position }),
    }));
    const blocks = () => docToJSON(docFromUpdate(state)).content ?? [];
    return {
      outline: () => blocks().map((n) => (n.type === 'dataBlock' ? `block ${n.attrs?.title}` : n.type === 'bulletList' ? 'list' : (n.content?.map((c) => c.text).join('') ?? ''))),
      idOf: (text: string) => blocks().find((n) => n.content?.map((c) => c.text).join('') === text)?.attrs?.id,
      ids: () => blocks().map((n) => n.attrs?.id),
    };
  }

  it('keeps the reading order: text, chart, text, kpis, each after the last one inserted', async () => {
    const paper = await realPaper();
    const res = await registered.create_paper.cb({ title: 'T', content: [{ markdown: '# Revenue\n\nIntro' }, { kind: 'chart', chart }, { markdown: 'It rose.\n\nMostly in EMEA.' }, { kind: 'story', story: kpis }] });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(res.content[0].text)).toMatchObject({ id: PAPER_ID, blocks_added: 2 });
    expect(JSON.parse(res.content[0].text).content_errors).toBeUndefined();
    expect(createPaper).toHaveBeenCalledWith(expect.objectContaining({ markdown: '# Revenue\n\nIntro' }));
    expect(executeEditPaper.mock.calls[0][1]).toMatchObject({ mode: 'direct' });
    // The editors' trailing empty paragraph stays last.
    expect(paper.outline()).toEqual(['Revenue', 'Intro', 'block chart', 'It rose.', 'Mostly in EMEA.', 'block story', '']);
  });

  it("puts a session's blocks after all of content, in the session's order", async () => {
    const paper = await realPaper();
    loadSessionArtifacts.mockResolvedValueOnce(
      sessionResult([
        { id: 'a1', type: 'block', title: null, data: { kind: 'callout', tone: 'insight', body: 'b' }, query: null, queryParams: null, connectionId: null },
        { id: 'a2', type: 'chart', title: null, data: { type: 'bar', data: [{ m: 'Jan', n: 1 }], xAxis: 'm', yAxis: 'n' }, query: null, queryParams: null, connectionId: null },
      ]),
    );
    const res = await registered.create_paper.cb({ title: 'T', content: [{ markdown: 'Intro' }, { kind: 'chart', chart }, { markdown: 'Outro' }], from_session_id: PAPER_ID });
    expect(JSON.parse(res.content[0].text)).toMatchObject({ blocks_added: 3, from_session: { blocks: 2, refreshable: 0, snapshot_only: ['callout block', 'chart'] } });
    expect(paper.outline()).toEqual(['Intro', 'block chart', 'Outro', 'block story', 'block chart', '']);
  });

  it("keeps the order when content starts with a block, from createPaper's empty paragraph", async () => {
    const paper = await realPaper();
    await registered.create_paper.cb({ title: 'T', content: [{ kind: 'chart', chart }, { markdown: 'Below the chart.' }, { kind: 'story', story: kpis }] });
    expect(createPaper).toHaveBeenCalledWith(expect.objectContaining({ markdown: undefined }));
    // The block takes the empty paragraph's place at the top, not a line below it.
    expect(paper.outline()).toEqual(['block chart', 'Below the chart.', 'block story', '']);
  });

  it("puts the first block right after text that ends on a heading, not after createPaper's trailing paragraph", async () => {
    const paper = await realPaper();
    await registered.create_paper.cb({ title: 'T', content: [{ markdown: '# Revenue\n\n## MRR trend' }, { kind: 'chart', chart }, { markdown: 'After.' }] });
    expect(paper.outline()).toEqual(['Revenue', 'MRR trend', 'block chart', 'After.', '']);
  });

  it('puts the first block right after text that ends on a list, and names the list as a failed block\'s anchor', async () => {
    const paper = await realPaper();
    await registered.create_paper.cb({ title: 'T', content: [{ markdown: 'Intro\n\n- a\n- b' }, { kind: 'chart', chart }] });
    expect(paper.outline()).toEqual(['Intro', 'list', 'block chart', '']);
    const again = await realPaper();
    executeInsertPaperBlock.mockRejectedValueOnce(new Error('connection reset'));
    const res = await registered.create_paper.cb({ title: 'T', content: [{ markdown: 'Intro\n\n- a\n- b' }, { kind: 'chart', chart }] });
    const [listId] = again.outline().flatMap((_, i, all) => (all[i] === 'list' ? [i] : []));
    expect(JSON.parse(res.content[0].text).content_errors[0].after_block_id).toBe(again.ids()[listId]);
  });

  it('lets a failed first block be retried at the start through edit_paper', async () => {
    const paper = await realPaper();
    executeInsertPaperBlock.mockRejectedValueOnce(new Error('connection reset'));
    const res = await registered.create_paper.cb({ title: 'T', content: [{ kind: 'chart', chart }, { markdown: 'Below.' }] });
    expect(JSON.parse(res.content[0].text).content_errors[0]).toMatchObject({ at: 'content[0]', after_block_id: null });
    loadOwnOrgPaper.mockResolvedValueOnce({ paper: { id: PAPER_ID, orgId: 'org1' }, access: { canEdit: true, canManage: true } });
    const edited = await registered.edit_paper.cb({ paper_id: PAPER_ID, blocks: [{ kind: 'chart', chart, position: 'start' }] });
    expect(edited.isError).toBeFalsy();
    expect(executeInsertPaperBlock.mock.lastCall![0]).toMatchObject({ position: 'start', after_block_id: undefined });
    expect(paper.outline()).toEqual(['block chart', 'Below.', '']);
  });

  it("names the created text's last block as a failed first item's anchor", async () => {
    const paper = await realPaper();
    executeInsertPaperBlock.mockRejectedValueOnce(new Error('connection reset'));
    const res = await registered.create_paper.cb({ title: 'T', content: [{ markdown: '# Revenue\n\nIntro' }, { kind: 'chart', chart }, { markdown: 'Outro' }] });
    expect(JSON.parse(res.content[0].text).content_errors).toEqual([{ at: 'content[1]', error: 'Not inserted: something went wrong. Try again shortly.', after_block_id: paper.idOf('Intro') }]);
    expect(paper.outline()).toEqual(['Revenue', 'Intro', 'Outro']);
  });

  it('reports an item it could not insert by its index and anchor, and goes on after the last one that was', async () => {
    executeEditPaper.mockResolvedValueOnce({ error: new PaperTooLargeError().message });
    const res = await registered.create_paper.cb({ title: 'T', content: [{ kind: 'chart', chart }, { markdown: 'x' }, { kind: 'chart', chart }] });
    expect(JSON.parse(res.content[0].text)).toMatchObject({ blocks_added: 2, content_errors: [{ at: 'content[1]', error: new PaperTooLargeError().message, after_block_id: 'b1' }] });
    expect(executeInsertPaperBlock.mock.calls[1][0]).toMatchObject({ after_block_id: 'b1' });
  });

  it("answers 'Not inserted.' for an insert that reports neither ids nor an error, anchored at the start", async () => {
    executeInsertPaperBlock.mockResolvedValueOnce({});
    const res = await registered.create_paper.cb({ title: 'T', content: [{ kind: 'chart', chart }, { kind: 'chart', chart }] });
    expect(JSON.parse(res.content[0].text)).toMatchObject({ blocks_added: 1, content_errors: [{ at: 'content[0]', error: 'Not inserted.', after_block_id: null }] });
    expect(executeInsertPaperBlock.mock.calls[1][0]).toMatchObject({ after_block_id: undefined });
  });

  it("names no anchor for a failed item while the opening text's last block can't be read, null being the start", async () => {
    readPaperState.mockRejectedValueOnce(new Error('connection reset'));
    executeInsertPaperBlock.mockRejectedValueOnce(new Error('connection reset')).mockResolvedValueOnce({ error: 'No room.' });
    executeEditPaper.mockResolvedValueOnce({ mode: 'direct', results: [{ op: 'insert', ok: true, blockIds: ['t1', 't2'] }] });
    const res = await registered.create_paper.cb({ title: 'T', content: [{ markdown: '# Revenue' }, { kind: 'chart', chart }, { markdown: 'After.' }, { kind: 'chart', chart }] });
    expect(JSON.parse(res.content[0].text).content_errors).toEqual([
      { at: 'content[1]', error: 'Not inserted: something went wrong. Try again shortly; read_paper to find where it goes.' },
      // Known again once an insert reports its ids.
      { at: 'content[3]', error: 'No room.', after_block_id: 't2' },
    ]);
    expect(executeEditPaper.mock.calls[0][0]).toMatchObject({ edits: [{ after_block_id: undefined }] });
  });

  it('reads no anchor when nothing follows the opening text', async () => {
    await registered.create_paper.cb({ title: 'T', content: [{ markdown: '# Revenue' }] });
    expect(readPaperState).not.toHaveBeenCalled();
    expect(createPaper).toHaveBeenCalledWith(expect.objectContaining({ markdown: '# Revenue' }));
  });

  it('returns the paper id when an insert throws, keeping the real error in the log', async () => {
    const thrown = new Error('relation "app.artifacts" violates constraint "artifacts_pkey"');
    executeInsertPaperBlock.mockRejectedValueOnce(thrown).mockRejectedValueOnce(new PaperTooLargeError());
    executeEditPaper.mockRejectedValueOnce(new Error('socket hang up'));
    const res = await registered.create_paper.cb({ title: 'T', content: [{ kind: 'chart', chart }, { kind: 'chart', chart }, { markdown: 'x' }, { kind: 'chart', chart }] });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).not.toContain('artifacts');
    expect(JSON.parse(res.content[0].text)).toMatchObject({
      id: PAPER_ID,
      blocks_added: 1,
      content_errors: [
        { at: 'content[0]', error: 'Not inserted: something went wrong. Try again shortly.', after_block_id: null },
        { at: 'content[1]', error: new PaperTooLargeError().message, after_block_id: null },
        { at: 'content[2]', error: 'Not inserted: something went wrong. Try again shortly.', after_block_id: null },
      ],
    });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('content[0]'), thrown);
  });

  it('returns the paper id when a block in blocks throws', async () => {
    executeInsertPaperBlock.mockRejectedValueOnce(new Error('connection reset'));
    const res = await registered.create_paper.cb({ title: 'T', markdown: 'x', blocks: [{ kind: 'chart', chart }, { kind: 'chart', chart }] });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(res.content[0].text)).toMatchObject({ id: PAPER_ID, blocks_added: 1, block_errors: [{ ok: false, error: 'Not inserted: something went wrong. Try again shortly.' }] });
  });

  it('refuses content with more than 40 blocks', async () => {
    const res = await registered.create_paper.cb({ title: 'T', content: Array.from({ length: 41 }, () => ({ kind: 'chart', chart })) });
    expect(res).toMatchObject({ isError: true, content: [{ text: 'No paper was created: content has 41 blocks; at most 40.' }] });
    expect(createPaper).not.toHaveBeenCalled();
  });

  it('refuses text that renders to nothing, with the bad blocks, before creating the paper', async () => {
    const res = await registered.create_paper.cb({ title: 'T', content: [{ markdown: 'ok' }, { markdown: '<!-- note -->' }, { markdown: '   ' }, { kind: 'chart', chart: { ...chart, chart_type: 'donut' } }] });
    expect(res.isError).toBe(true);
    const lines = res.content[0].text.split('\n');
    expect(lines[0]).toBe('No paper was created: fix these items and call again.');
    expect(lines).toContainEqual(expect.stringMatching(/^content\[1\]\.markdown: renders to nothing/));
    expect(lines).toContainEqual(expect.stringMatching(/^content\[2\]\.markdown: renders to nothing/));
    expect(lines).toContainEqual(expect.stringMatching(/^content\[3\]\.chart\.chart_type: /));
    expect(lines.some((l) => l.startsWith('content[0]'))).toBe(false);
    expect(createPaper).not.toHaveBeenCalled();
  });

  it('refuses content with markdown or blocks', async () => {
    for (const extra of [{ markdown: 'x' }, { blocks: [{ kind: 'chart', chart }] }]) {
      const res = await registered.create_paper.cb({ title: 'T', content: [{ markdown: 'y' }], ...extra });
      expect(res).toEqual({ content: [{ type: 'text', text: 'No paper was created: give content alone, or markdown and blocks, not both.' }], isError: true });
    }
    expect(createPaper).not.toHaveBeenCalled();
  });

  it("refuses a chart whose series key isn't a y_axis column, creating nothing, and takes a valid two-axis chart", async () => {
    const twoAxis = { data: [{ m: 'Jan', n: 1, rate: 40 }], chart_type: 'bar', x_axis: 'm', y_axis: ['n', 'rate'] };
    const bad = await registered.create_paper.cb({ title: 'T', content: [{ markdown: 'a' }, { kind: 'chart', chart: { ...twoAxis, series: [{ key: 'pct', axis: 'right' }] } }] });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toMatch(/^content\[1\]\.chart\.series: series key "pct" is not one of the y_axis columns \(n, rate\)/m);
    expect(createPaper).not.toHaveBeenCalled();
    expect(executeInsertPaperBlock).not.toHaveBeenCalled();

    const series = [{ key: 'rate', type: 'line', axis: 'right' }];
    const ok = await registered.create_paper.cb({ title: 'T', content: [{ markdown: 'a' }, { kind: 'chart', chart: { ...twoAxis, series } }] });
    expect(ok.isError).toBeFalsy();
    expect(createPaper).toHaveBeenCalledTimes(1);
    expect(executeInsertPaperBlock.mock.calls[0][0]).toMatchObject({ kind: 'chart', chart: { series } });
  });

  it('creates no paper when a block in content is bad, naming it by its content index', async () => {
    const res = await registered.create_paper.cb({ title: 'T', content: [{ markdown: 'a' }, { kind: 'chart', chart }, { markdown: 'b' }, { kind: 'chart', chart: { ...chart, chart_type: 'donut' } }] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/^content\[3\]\.chart\.chart_type: /m);
    expect(res.content[0].text).not.toMatch(/content\[1\]/);
    expect(createPaper).not.toHaveBeenCalled();
    expect(executeInsertPaperBlock).not.toHaveBeenCalled();
  });

  it("caps content's text as markdown is capped, all of it together", async () => {
    const res = await registered.create_paper.cb({ title: 'T', content: [{ markdown: 'a'.repeat(150_000) }, { markdown: 'b'.repeat(60_000) }] });
    expect(res).toMatchObject({ isError: true, content: [{ text: "No paper was created: content's text is 210000 characters; at most 200000." }] });
    expect(createPaper).not.toHaveBeenCalled();
  });

  it('labels the paper it builds from content', async () => {
    const res = await registered.create_paper.cb({ title: 'T', content: [{ markdown: 'x' }, { kind: 'chart', chart }], labels: ['Board'] });
    expect(setPaperLabelsByName).toHaveBeenCalledWith(PAPER_ID, ['Board'], { id: 'u1', email: 'u@acme.com' }, 'org1');
    expect(JSON.parse(res.content[0].text)).toMatchObject({ blocks_added: 1, labels: ['Board'] });
  });

  it('takes text and blocks strictly, blocks without an anchor', () => {
    const content = registered.create_paper.config.inputSchema.content;
    expect(content.safeParse([{ markdown: 'x' }, { kind: 'chart', chart }, { kind: 'story', story: kpis }]).success).toBe(true);
    expect(content.safeParse([{ markdown: 'x', chart }]).success).toBe(false);
    expect(content.safeParse([{ kind: 'chart', chart, markdown: 'x' }]).success).toBe(false);
    expect(content.safeParse([{ kind: 'chart', chart, after_block_id: 'b0' }]).success).toBe(false);
    expect(content.safeParse([{ markdown: '' }]).success).toBe(false);
    expect(content.safeParse([]).success).toBe(false);
  });
});

describe('create_paper: from_session_id', () => {
  const conn = (id: string, isDefault = false) => ({ id, label: id, type: 'snowflake' as const, dialect: 'snowflake' as const, default: isDefault, scope: [] });
  const chartData = (title: string) => ({ type: 'bar', data: [{ m: 'Jan', n: 1 }], xAxis: 'm', yAxis: 'n', title, colors: ['#10b981'] });
  const artifact = (title: string, over: Record<string, unknown> = {}) => ({ id: title, type: 'chart', title, data: chartData(title), query: null, queryParams: null, connectionId: null, ...over });
  const callout = { id: 'c', type: 'block', title: null, data: { kind: 'callout', tone: 'caveat', title: 'Late data', body: 'October is partial.' }, query: null, queryParams: null, connectionId: null };
  const session = (...artifacts: { id: string; data: unknown }[]) => {
    const result = sessionResult(artifacts);
    loadSessionArtifacts.mockResolvedValue(result);
    return result;
  };
  const create = (args: Record<string, unknown> = {}) => registered.create_paper.cb({ title: 'T', from_session_id: PAPER_ID, ...args });
  const inserted = () => executeInsertPaperBlock.mock.calls.map(([input]) => input);
  const out = (res: Awaited<ReturnType<typeof create>>) => JSON.parse(res.content[0].text);

  beforeEach(() => {
    loadSessionArtifacts.mockReset();
    listRunConnections.mockResolvedValue([conn('warehouse', true), conn('finance')]);
  });

  it("reads the session as the token's owner and creates nothing when it can't be used", async () => {
    loadSessionArtifacts.mockResolvedValue({ error: 'that from_session_id does not exist or belongs to someone else.' });
    const res = await create({ markdown: 'x' });
    expect(loadSessionArtifacts).toHaveBeenCalledWith(PAPER_ID, AUTH);
    expect(res).toMatchObject({ isError: true, content: [{ text: 'No paper was created: that from_session_id does not exist or belongs to someone else.' }] });
    expect(createPaper).not.toHaveBeenCalled();
  });

  it("keeps a chart's SQL on its connection, the default's when it has none, and inserts the rest as snapshots", async () => {
    session(artifact('Default', { query: 'SELECT 1' }), artifact('Finance', { query: 'SELECT 2', connectionId: 'finance' }), callout, artifact('No SQL'));
    const res = await create();
    expect(res.isError).toBeFalsy();
    expect(inserted()).toEqual([
      expect.objectContaining({ kind: 'chart', chart: expect.objectContaining({ chart_type: 'bar', x_axis: 'm', y_axis: 'n', title: 'Default' }), sql: 'SELECT 1', connection: 'warehouse' }),
      expect.objectContaining({ sql: 'SELECT 2', connection: 'finance' }),
      expect.objectContaining({ kind: 'story', story: { kind: 'callout', tone: 'caveat', title: 'Late data', body: 'October is partial.' }, sql: undefined }),
      expect.objectContaining({ chart: expect.objectContaining({ title: 'No SQL' }), sql: undefined }),
    ]);
    expect(out(res)).toMatchObject({ blocks_added: 4, from_session: { blocks: 4, refreshable: 2, snapshot_only: ['Late data', 'No SQL'] } });
    expect(out(res).from_session).not.toHaveProperty('dropped');
    expect(out(res).from_session).not.toHaveProperty('warnings');
  });

  it('inserts a chart whose connection is gone as a snapshot, and says so', async () => {
    session(artifact('Old', { query: 'SELECT 1', connectionId: 'deleted_db' }));
    const res = await create();
    expect(inserted()[0]).toMatchObject({ sql: undefined, connection: undefined });
    expect(out(res).from_session).toEqual({ blocks: 1, refreshable: 0, snapshot_only: ['Old'], warnings: ['"Old" is a snapshot: its connection "deleted_db" no longer exists, so its SQL can\'t be refreshed.'] });
  });

  it("inserts SQL charts as snapshots when the org's connections can't be read", async () => {
    listRunConnections.mockRejectedValue(new Error('bad config'));
    session(artifact('A', { query: 'SELECT 1' }));
    const res = await create();
    expect(res.isError).toBeFalsy();
    expect(inserted()[0]).toMatchObject({ sql: undefined });
    expect(out(res).from_session.warnings).toEqual([expect.stringMatching(/^"A" is a snapshot: the org's connections could not be read/)]);
  });

  it("skips a session block that fails the checks, with a warning, rather than refuse the call", async () => {
    session(artifact('Flow', { data: { ...chartData('Flow'), type: 'sankey' } }), artifact('Fine'));
    const res = await create();
    expect(res.isError).toBeFalsy();
    expect(inserted()).toHaveLength(1);
    expect(out(res).from_session).toMatchObject({ blocks: 1, snapshot_only: ['Fine'], warnings: [expect.stringMatching(/^"Flow" was left out: from_session\[0\]\.chart\.chart_type: /)] });
  });

  it("keeps a two-axis chart's series", async () => {
    const series = [{ key: 'n', type: 'bar' }, { key: 'rate', type: 'line', axis: 'right' }];
    session(artifact('Combo', { data: { ...chartData('Combo'), data: [{ m: 'Jan', n: 1, rate: 40 }], yAxis: ['n', 'rate'], series } }));
    const res = await create();
    expect(res.isError).toBeFalsy();
    expect(inserted()[0]).toMatchObject({ kind: 'chart', chart: { y_axis: ['n', 'rate'], series } });
  });

  it('skips a saved block too malformed to read back', async () => {
    session({ ...callout, data: { kind: 'table', title: 'Broken' } }, artifact('Fine'));
    const res = await create();
    expect(res.isError).toBeFalsy();
    expect(out(res).from_session).toMatchObject({ blocks: 1, warnings: [expect.stringMatching(/^"Broken" was left out: from_session\[0\]\.story/)] });
  });

  it("still refuses the caller's own bad block, creating nothing", async () => {
    session(artifact('Fine'));
    const res = await create({ blocks: [{ kind: 'chart', chart: { data: [{ m: 'Jan', n: 1 }], chart_type: 'donut', x_axis: 'm', y_axis: 'n' } }] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/^blocks\[0\]\.chart\.chart_type: /m);
    expect(createPaper).not.toHaveBeenCalled();
  });

  it("puts the session's blocks after the markdown and before the caller's blocks", async () => {
    session(artifact('S1'), artifact('S2'));
    const res = await create({ markdown: 'Intro', blocks: [{ kind: 'chart', chart: { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n', title: 'Mine' } }] });
    expect(createPaper).toHaveBeenCalledWith(expect.objectContaining({ markdown: 'Intro' }));
    expect(inserted().map((i) => i.chart.title)).toEqual(['S1', 'S2', 'Mine']);
    expect(out(res)).toMatchObject({ blocks_added: 3, from_session: { blocks: 2 } });
  });

  it("takes the session's latest blocks that fit in 40 after the caller's, reporting the rest as dropped", async () => {
    session(...['S1', 'S2', 'S3', 'S4'].map((t) => artifact(t)));
    const chart = { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' };
    const res = await create({ blocks: Array.from({ length: 38 }, () => ({ kind: 'chart', chart })) });
    expect(inserted()).toHaveLength(40);
    expect(inserted().slice(0, 2).map((i) => i.chart.title)).toEqual(['S3', 'S4']);
    expect(out(res).from_session).toMatchObject({ blocks: 2, dropped: 2 });
  });

  it("reports a session block that didn't go in as a warning, not a content error to retry, and leaves it out of the counts", async () => {
    session(artifact('S1', { query: 'SELECT 1' }), artifact('S2'));
    executeInsertPaperBlock.mockResolvedValueOnce({ result: { ok: true, blockIds: ['b1'] } }).mockResolvedValueOnce({ error: 'Paper too large' }).mockResolvedValueOnce({ result: { ok: true, blockIds: ['b2'] } });
    const res = await create({ content: [{ kind: 'chart', chart: { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' } }] });
    expect(out(res)).toMatchObject({ blocks_added: 2, from_session: { blocks: 1, refreshable: 0, snapshot_only: ['S2'], warnings: ['"S1" was not inserted: Paper too large'] } });
    expect(out(res)).not.toHaveProperty('content_errors');
  });

  it('does the same beside legacy blocks, keeping the caller\'s own failures in block_errors', async () => {
    session(artifact('S1'));
    executeInsertPaperBlock.mockResolvedValueOnce({ error: 'Paper too large' }).mockResolvedValueOnce({ error: 'Mine failed' });
    const res = await create({ blocks: [{ kind: 'chart', chart: { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' } }, { kind: 'chart', chart: { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' } }] });
    expect(out(res)).toMatchObject({ blocks_added: 1, block_errors: [{ ok: false, error: 'Mine failed' }], from_session: { blocks: 0, warnings: ['"S1" was not inserted: Paper too large'] } });
  });

  it("inserts a chart whose SQL fails a check as a snapshot, with a warning", async () => {
    session(artifact('Multi', { query: 'SELECT 1; SELECT 2' }));
    const res = await create();
    expect(inserted()[0]).toMatchObject({ chart: expect.objectContaining({ title: 'Multi' }), sql: undefined, connection: undefined });
    expect(out(res).from_session).toMatchObject({ blocks: 1, refreshable: 0, snapshot_only: ['Multi'], warnings: [expect.stringMatching(/^"Multi" is a snapshot: its SQL can't back a block \(from_session\[0\]\.sql: only a single read-only SELECT/)] });
  });

  it("inserts a chart as a snapshot when its connection can't be named: two connections, no default", async () => {
    listRunConnections.mockResolvedValue([conn('a'), conn('b')]);
    session(artifact('Unnamed', { query: 'SELECT 1' }));
    const res = await create();
    expect(inserted()[0]).toMatchObject({ sql: undefined });
    expect(out(res).from_session.warnings).toEqual([expect.stringMatching(/^"Unnamed" is a snapshot: .*connection: name the connection the sql ran on/)]);
  });

  it('inserts a chart run at a row limit Refresh would not keep as a snapshot', async () => {
    session(artifact('Big', { query: 'SELECT 1', queryParams: { limit: 2000 } }), artifact('Default', { query: 'SELECT 2', queryParams: { limit: 500 } }), artifact('Old', { query: 'SELECT 3' }));
    const res = await create();
    expect(inserted().map((i) => i.sql)).toEqual([undefined, 'SELECT 2', 'SELECT 3']);
    expect(out(res).from_session).toMatchObject({ refreshable: 2, snapshot_only: ['Big'], warnings: ['"Big" is a snapshot: its SQL ran with a 2000-row limit and Refresh runs at 500, which would change its rows.'] });
  });

  it('checks newest first and stops once the room is filled, keeping the reading order', async () => {
    session(artifact('S1'), artifact('S2'), artifact('Bad', { data: { ...chartData('Bad'), type: 'sankey' } }), artifact('S4'));
    const chart = { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' };
    const res = await create({ blocks: Array.from({ length: 38 }, () => ({ kind: 'chart', chart })) });
    expect(inserted().slice(0, 2).map((i) => i.chart.title)).toEqual(['S2', 'S4']);
    expect(out(res).from_session).toMatchObject({ blocks: 2, dropped: 1, warnings: [expect.stringMatching(/^"Bad" was left out: from_session\[2\]/)] });
  });

  it('reads the data of only the newest blocks that could still fit', async () => {
    const { loadData } = session(...['S1', 'S2', 'S3', 'S4'].map((t) => artifact(t)));
    const chart = { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' };
    await create({ blocks: Array.from({ length: 38 }, () => ({ kind: 'chart', chart })) });
    expect(loadData.mock.calls).toEqual([[['S3', 'S4']]]);
  });

  it('reads the next newest batch, the room still left, when a block is left out', async () => {
    const { loadData } = session(artifact('S1'), artifact('S2'), artifact('Bad', { data: { ...chartData('Bad'), type: 'sankey' } }), artifact('S4'));
    const chart = { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' };
    await create({ blocks: Array.from({ length: 38 }, () => ({ kind: 'chart', chart })) });
    expect(loadData.mock.calls).toEqual([[['Bad', 'S4']], [['S2']]]);
  });

  it('leaves out a row gone before its data was read', async () => {
    const result = session(artifact('Gone'), artifact('Fine'));
    result.loadData.mockResolvedValueOnce(new Map([['Fine', chartData('Fine')]]));
    const res = await create();
    expect(out(res).from_session).toMatchObject({ blocks: 1, snapshot_only: ['Fine'], warnings: [expect.stringMatching(/^"Gone" was left out: from_session\[0\]\.chart/)] });
  });

  it('says when the session had more analyses than a call reads', async () => {
    loadSessionArtifacts.mockResolvedValue(sessionResult([artifact('S1')], true));
    const res = await create();
    expect(out(res).from_session).toMatchObject({ blocks: 1, warnings: ['Only the newest 200 analyses in the session were read; older ones were left out.'] });
  });

  it('skips a row whose data is JSON null rather than fail the call', async () => {
    session(artifact('Null', { data: null }), artifact('Fine'));
    const res = await create();
    expect(res.isError).toBeFalsy();
    expect(out(res).from_session).toMatchObject({ blocks: 1, warnings: [expect.stringMatching(/^"Null" was left out: from_session\[0\]\.chart/)] });
  });

  it('records the session and the blocks it gave in the audit event', async () => {
    recordAuditEventBestEffort.mockClear();
    session(artifact('S1'), artifact('S2'));
    await create();
    expect(recordAuditEventBestEffort).toHaveBeenCalledWith(expect.objectContaining({ action: 'paper.create', metadata: { via: 'mcp', viewAccess: 'private', fromSessionId: PAPER_ID, sessionBlocks: 2 } }));
  });

  it('refuses a session with nothing to build a paper from when no text is given', async () => {
    session();
    const res = await create();
    expect(res).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/^No paper was created: nothing to build a paper from\./) }] });
    expect(createPaper).not.toHaveBeenCalled();
  });

  it('builds the paper from the text alone when the session has no blocks', async () => {
    session();
    const res = await create({ markdown: 'Just text' });
    expect(res.isError).toBeFalsy();
    expect(out(res)).toMatchObject({ blocks_added: 0, from_session: { blocks: 0, refreshable: 0, snapshot_only: [] } });
  });
});

describe('edit_paper', () => {
  it('renames and shares through updatePaperMeta, as the web PATCH does', async () => {
    const loaded = { paper: { id: PAPER_ID, sessionId: 's1' }, access: { canEdit: true, canManage: true } };
    loadOwnOrgPaper.mockResolvedValueOnce(loaded);
    updatePaperMeta.mockResolvedValueOnce({ ok: true, paper: { title: 'Q3 revenue', viewAccess: 'public' } });
    const res = await registered.edit_paper.cb({ paper_id: PAPER_ID, title: ' Q3  revenue', view_access: 'public' });
    expect(updatePaperMeta).toHaveBeenCalledWith(loaded, 'org1', { email: 'u@acme.com' }, { title: ' Q3  revenue', view_access: 'public' }, 'mcp');
    expect(JSON.parse(res.content[0].text).updated).toEqual({ title: 'Q3 revenue', view_access: 'public' });
  });

  it("returns updatePaperMeta's refusal", async () => {
    loadOwnOrgPaper.mockResolvedValueOnce({ paper: { id: PAPER_ID }, access: { canEdit: true, canManage: false } });
    updatePaperMeta.mockResolvedValueOnce({ ok: false, status: 403, error: 'Only the owner can change sharing' });
    const res = await registered.edit_paper.cb({ paper_id: PAPER_ID, view_access: 'public' });
    expect(res).toEqual({ content: [{ type: 'text', text: 'Only the owner can change sharing' }], isError: true });
  });

  it('reports a rename and re-share it committed when the edits after them fail', async () => {
    loadOwnOrgPaper.mockResolvedValueOnce({ paper: { id: PAPER_ID }, access: { canEdit: true, canManage: true } });
    updatePaperMeta.mockResolvedValueOnce({ ok: true, paper: { title: 'Q3', viewAccess: 'public' } });
    executeEditPaper.mockResolvedValueOnce({ error: new PaperTooLargeError().message });
    const res = await registered.edit_paper.cb({ paper_id: PAPER_ID, title: 'Q3', view_access: 'public', edits: [{ op: 'insert', markdown: 'x' }] });
    expect(res.isError).toBe(true);
    expect(JSON.parse(res.content[0].text)).toMatchObject({ updated: { title: 'Q3', view_access: 'public' }, error: new PaperTooLargeError().message });
  });

  it('answers a failed edit with its message alone when nothing else changed', async () => {
    loadOwnOrgPaper.mockResolvedValueOnce({ paper: { id: PAPER_ID }, access: { canEdit: true, canManage: true } });
    executeEditPaper.mockResolvedValueOnce({ error: 'The user can view this paper but not edit it.' });
    const res = await registered.edit_paper.cb({ paper_id: PAPER_ID, edits: [{ op: 'insert', markdown: 'x' }] });
    expect(res).toEqual({ content: [{ type: 'text', text: 'The user can view this paper but not edit it.' }], isError: true });
  });

  it('takes a comment thread id as a UUID only', () => {
    const comment = registered.edit_paper.config.inputSchema.comment;
    expect(comment.safeParse({ body: 'x', thread_id: 'not-a-uuid' }).success).toBe(false);
    expect(comment.safeParse({ body: 'x', thread_id: PAPER_ID }).success).toBe(true);
  });
});

describe('labels', () => {
  const editable = (canEdit: boolean) => loadOwnOrgPaper.mockResolvedValue({ paper: { id: PAPER_ID, orgId: 'org1' }, access: { canEdit } });

  it("labels a new paper as the token's owner", async () => {
    const res = await registered.create_paper.cb({ title: 'T', labels: ['Board'] });
    expect(setPaperLabelsByName).toHaveBeenCalledWith(PAPER_ID, ['Board'], { id: 'u1', email: 'u@acme.com' }, 'org1');
    expect(JSON.parse(res.content[0].text).labels).toEqual(['Board']);
  });

  it("replaces an editable paper's labels and nudges its open tabs", async () => {
    editable(true);
    const res = await registered.edit_paper.cb({ paper_id: PAPER_ID, labels: [] });
    expect(setPaperLabelsByName).toHaveBeenCalledWith(PAPER_ID, [], { id: 'u1', email: 'u@acme.com' }, 'org1');
    expect(res.isError).toBeFalsy();
    expect(notifyPaper).toHaveBeenCalledWith({ paperId: PAPER_ID, kind: 'meta' });
  });

  it('says the labels changed when edits after them fail', async () => {
    editable(true);
    executeEditPaper.mockResolvedValueOnce({ error: 'replace: text not found' });
    const res = await registered.edit_paper.cb({ paper_id: PAPER_ID, labels: ['Board'], edits: [{ op: 'replace', find: 'x', replace: 'y' }] });
    expect(res.isError).toBe(true);
    expect(JSON.parse(res.content[0].text)).toMatchObject({ labels: ['Board'], error: 'replace: text not found' });
  });

  it('refuses a viewer before anything else commits', async () => {
    editable(false);
    const res = await registered.edit_paper.cb({ paper_id: PAPER_ID, title: 'New', labels: ['Board'] });
    expect(res.isError).toBe(true);
    expect(updatePaperMeta).not.toHaveBeenCalled();
    expect(setPaperLabelsByName).not.toHaveBeenCalled();
  });

  it("refuses a viewer's blocks before anything is written or commented", async () => {
    editable(false);
    executeCommentOnPaper.mockClear();
    const chart = { data: [{ m: 'Jan', n: 1 }], chart_type: 'bar', x_axis: 'm', y_axis: 'n' };
    const res = await registered.edit_paper.cb({ paper_id: PAPER_ID, title: 'New', blocks: [{ kind: 'chart', chart }], comment: { body: 'x', quote: 'y' } });
    expect(res).toEqual({ content: [{ type: 'text', text: "You can view this paper but not edit it, so you can't add blocks to it." }], isError: true });
    expect(updatePaperMeta).not.toHaveBeenCalled();
    expect(executeInsertPaperBlock).not.toHaveBeenCalled();
    expect(executeCommentOnPaper).not.toHaveBeenCalled();
  });
});
