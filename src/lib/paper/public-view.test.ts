import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { docFromUpdate, docToJSON, fragmentOf, jsonToUpdate, markAttributes, topLevelBlocks, updateSanitizer } from './ydoc';
import { PUBLIC_SUGGESTION_AUTHOR, toPublicPaperJSON } from './public-view';
import type { PMNode } from './types';

/** What a signed-out or other-org reader of a public paper is sent. */

const EMAIL = 'mcp-caller@acme.com';
const SQL = 'select secret_margin from finance.deals';
const GRAIN_SQL = 'select week, secret_margin from finance.weekly';

const paper: PMNode = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      attrs: { id: 'p1' },
      content: [
        { type: 'text', text: 'Margins ' },
        { type: 'text', text: 'rose', marks: [{ type: 'suggestionInsert', attrs: { id: 's1', author: EMAIL, runId: null } }] },
        { type: 'text', text: ' fell', marks: [{ type: 'suggestionDelete', attrs: { id: 's2', author: 'query', runId: 'run-1' } }] },
      ],
    },
    {
      type: 'dataBlock',
      attrs: {
        id: 'b1',
        kind: 'chart',
        title: 'Margin',
        payload: { type: 'line', title: 'Margin', data: [{ week: 'w1', m: 1 }], xKey: 'week', yKeys: ['m'], granularity: { current: 'week', options: [{ value: 'week', label: 'Week', query: GRAIN_SQL }] } },
        sql: SQL,
        connectionId: 'conn-finance',
        artifactId: 'art-1',
        sessionId: 'sess-1',
        suggestion: { id: 's3', kind: 'insert', author: EMAIL, runId: null },
      },
    },
    { type: 'paragraph', attrs: { id: 'p2' } },
  ],
};

const leaks = (bytes: Uint8Array) => ['secret_margin', EMAIL, 'conn-finance', 'art-1', 'sess-1'].filter((s) => Buffer.from(bytes).includes(s));

function block(json: PMNode): Record<string, unknown> {
  return json.content!.find((n) => n.type === 'dataBlock')!.attrs!;
}

function marksOf(json: PMNode) {
  return json.content![0].content!.flatMap((t) => t.marks ?? []).map((m) => m.attrs);
}

describe('updateSanitizer publicView', () => {
  it('sends the state without the blocks\' SQL, ids and grain queries, or a person\'s name on a suggestion', () => {
    const state = jsonToUpdate(paper);
    expect(leaks(state)).toHaveLength(5);
    const view = updateSanitizer(state, { publicView: true });
    const sent = view.state();
    expect(leaks(sent)).toEqual([]);
    const json = docToJSON(docFromUpdate(sent));
    expect(block(json)).toMatchObject({ sql: null, connectionId: null, artifactId: null, sessionId: null, title: 'Margin', suggestion: { id: 's3', author: PUBLIC_SUGGESTION_AUTHOR } });
    expect(block(json).payload).toMatchObject({ data: [{ week: 'w1', m: 1 }], granularity: { options: [{ value: 'week', has_query: true }] } });
    // query's suggestion keeps its name, not the run it came from.
    expect(marksOf(json)).toEqual([
      { id: 's1', author: PUBLIC_SUGGESTION_AUTHOR, runId: null },
      { id: 's2', author: 'query', runId: null },
    ]);
    expect(Buffer.from(sent).includes('run-1')).toBe(false);
    expect(json.content![0].content!.map((t) => t.text).join('')).toBe('Margins rose fell');
  });

  it('keeps them out of each later update, which still applies on top of what was sent', () => {
    const source = docFromUpdate(jsonToUpdate(paper));
    const view = updateSanitizer(Y.encodeStateAsUpdate(source), { publicView: true });
    const reader = docFromUpdate(view.state());

    // An editor refreshes the block on another query, and an MCP caller suggests more text.
    const before = Y.encodeStateVector(source);
    const b1 = topLevelBlocks(source).find((b) => b.getAttribute('id') === 'b1')!;
    b1.setAttribute('sql', `${SQL} -- v2`);
    b1.setAttribute('connectionId', 'conn-finance');
    const run = (fragmentOf(source).get(0) as Y.XmlElement).get(0) as Y.XmlText;
    run.insert(run.length, ' sharply', markAttributes({ type: 'suggestionInsert', attrs: { id: 's4', author: EMAIL, runId: null } }));
    const update = view.sanitize(Y.encodeStateAsUpdate(source, before))!;

    expect(leaks(update)).toEqual([]);
    Y.applyUpdate(reader, update);
    const json = docToJSON(reader);
    expect(block(json)).toMatchObject({ sql: null, connectionId: null });
    expect(json.content![0].content!.map((t) => t.text).join('')).toBe('Margins rose fell sharply');
    expect(marksOf(json).at(-1)).toEqual({ id: 's4', author: PUBLIC_SUGGESTION_AUTHOR, runId: null });

    // Accepting the suggestion (removing its mark) reaches the reader too.
    const before2 = Y.encodeStateVector(source);
    const keys = (run.toDelta() as Array<{ attributes?: Record<string, unknown> }>).flatMap((d) => Object.keys(d.attributes ?? {})).filter((k) => k.startsWith('suggestionInsert'));
    run.format(0, run.length, Object.fromEntries(keys.map((k) => [k, null])));
    Y.applyUpdate(reader, view.sanitize(Y.encodeStateAsUpdate(source, before2))!);
    expect(marksOf(docToJSON(reader)).map((m) => m!.id)).toEqual(['s2']);
  });

  it.each([
    ['options as an object', { options: {} }],
    ['a null option', { options: [null] }],
  ])('redacts every item, past a chart config with %s', (_name, granularity) => {
    const malformed: PMNode = {
      type: 'doc',
      content: [
        { type: 'dataBlock', attrs: { id: 'b0', kind: 'chart', payload: { type: 'bar', data: [], aggregate: { query: SQL }, granularity } } },
        ...paper.content!,
      ],
    };
    const view = updateSanitizer(jsonToUpdate(paper), { publicView: true });
    const update = view.sanitize(jsonToUpdate(malformed));
    expect(leaks(view.state())).toEqual([]);
    expect(leaks(update!)).toEqual([]);
    expect(leaks(updateSanitizer(jsonToUpdate(malformed), { publicView: true }).state())).toEqual([]);
    expect(JSON.stringify(toPublicPaperJSON(malformed))).not.toMatch(/secret_margin/);
  });

  it("keeps out the stored key of a person's suggestion mark, whose hash would let a reader test a guessed email", () => {
    const hashOf = (attrs: Record<string, unknown>) => Object.keys(markAttributes({ type: 'suggestionInsert', attrs }))[0].split('--')[1];
    const source = docFromUpdate(jsonToUpdate(paper));
    const view = updateSanitizer(Y.encodeStateAsUpdate(source), { publicView: true });
    const sent = view.state();
    expect(Buffer.from(jsonToUpdate(paper)).includes(hashOf({ id: 's1', author: EMAIL, runId: null }))).toBe(true);
    expect(Buffer.from(sent).includes(hashOf({ id: 's1', author: EMAIL, runId: null }))).toBe(false);

    // A later suggestion, then accepting it (its mark's end, under the same stored key).
    const reader = docFromUpdate(sent);
    const run = (fragmentOf(source).get(0) as Y.XmlElement).get(0) as Y.XmlText;
    let before = Y.encodeStateVector(source);
    run.insert(run.length, ' sharply', markAttributes({ type: 'suggestionInsert', attrs: { id: 's4', author: EMAIL, runId: null } }));
    const added = view.sanitize(Y.encodeStateAsUpdate(source, before))!;
    expect(Buffer.from(added).includes(hashOf({ id: 's4', author: EMAIL, runId: null }))).toBe(false);
    Y.applyUpdate(reader, added);
    expect(marksOf(docToJSON(reader)).map((m) => m!.id)).toEqual(['s1', 's2', 's4']);
    before = Y.encodeStateVector(source);
    const keys = (run.toDelta() as Array<{ attributes?: Record<string, unknown> }>).flatMap((d) => Object.keys(d.attributes ?? {})).filter((k) => k.startsWith('suggestionInsert'));
    run.format(0, run.length, Object.fromEntries(keys.map((k) => [k, null])));
    Y.applyUpdate(reader, view.sanitize(Y.encodeStateAsUpdate(source, before))!);
    expect(marksOf(docToJSON(reader)).map((m) => m!.id)).toEqual(['s2']);
  });

  it("strips a chart config's SQL from a block whatever its kind", () => {
    const relabelled: PMNode = { type: 'doc', content: [{ type: 'dataBlock', attrs: { id: 'b0', kind: 'table', payload: { type: 'bar', data: [], aggregate: { query: SQL } } } }] };
    expect(leaks(updateSanitizer(jsonToUpdate(relabelled), { publicView: true }).state())).toEqual([]);
    expect(JSON.stringify(toPublicPaperJSON(relabelled))).not.toMatch(/secret_margin/);
  });

  it("strips the SQL of a slide's chart", () => {
    const chart = { type: 'line', data: [], aggregate: { query: SQL }, granularity: { current: 'week', options: [{ value: 'week', label: 'Week', query: GRAIN_SQL }] } };
    const slide: PMNode = { type: 'doc', content: [{ type: 'dataBlock', attrs: { id: 'b0', kind: 'story', payload: { kind: 'slide', headline: 'Margins', notes: [], visual: { type: 'chart', chart } } } }] };
    expect(leaks(updateSanitizer(jsonToUpdate(slide), { publicView: true }).state())).toEqual([]);
    const json = toPublicPaperJSON(slide);
    expect(JSON.stringify(json)).not.toMatch(/secret_margin/);
    expect(block(json).payload).toMatchObject({ headline: 'Margins', visual: { type: 'chart', chart: { granularity: { options: [{ value: 'week', has_query: true }] } } } });
  });

  it('leaves the document as is for a reader of the paper\'s org', () => {
    const view = updateSanitizer(jsonToUpdate(paper));
    expect(leaks(view.state())).toHaveLength(5);
  });
});

describe('toPublicPaperJSON', () => {
  it('drops the same fields, without touching the document it was given', () => {
    const before = JSON.stringify(paper);
    const json = toPublicPaperJSON(paper);
    expect(JSON.stringify(paper)).toBe(before);
    expect(JSON.stringify(json)).not.toMatch(/secret_margin|mcp-caller|conn-finance|art-1|sess-1/);
    expect(block(json)).toMatchObject({ title: 'Margin', sql: null, suggestion: { author: PUBLIC_SUGGESTION_AUTHOR } });
    expect(marksOf(json)[1]).toEqual({ id: 's2', author: 'query', runId: null });
  });
});
