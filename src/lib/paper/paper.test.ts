import { describe, expect, it } from 'vitest';
import { applyEditsToDoc, type ApplyEditsInput } from './edit';
import { decidePaperAccess } from './access';
import { checkPaperAsset, sniffImageType } from './assets';
import { mentionsAgent } from './comments';
import { refreshedPayload } from './blocks';
import { markdownToBlocks, paperToMarkdown } from './markdown';
import { docFromUpdate, docToJSON, jsonToUpdate, topLevelBlocks } from './ydoc';
import type { StoryBlock } from '@/lib/story/types';

const input = (mode: 'suggest' | 'direct'): ApplyEditsInput => ({ paperId: 'p', orgId: 'o', mode, author: 'query', clientId: 'test' });

function docOf(markdown: string) {
  return docFromUpdate(jsonToUpdate({ type: 'doc', content: markdownToBlocks(markdown) }));
}

describe('paper edits', () => {
  it('suggests inserts, replacements and deletions without changing the text people wrote', () => {
    const doc = docOf('# Q3\n\nRevenue grew 10%.\n\nOld note.');
    const [heading, , note] = topLevelBlocks(doc).map((b) => String(b.getAttribute('id')));
    const results = applyEditsToDoc(
      doc,
      [
        { op: 'insert', markdown: 'Churn fell.', after_block_id: heading },
        { op: 'replace', find: '10%', replace: '12%' },
        { op: 'delete', block_id: note },
      ],
      input('suggest'),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(paperToMarkdown(docToJSON(doc), { annotations: true })).toBe('# Q3\n\n{+block+} Churn fell.\n\nRevenue grew {-10%-}{+12%+}.\n\n{-block-} Old note.');
  });

  it('applies edits directly for an author (MCP)', () => {
    const doc = docOf('Revenue grew **10%**.\n\nOld note.');
    const note = String(topLevelBlocks(doc)[1].getAttribute('id'));
    applyEditsToDoc(doc, [{ op: 'replace', find: '10%', replace: '12%' }, { op: 'delete', block_id: note }], input('direct'));
    // The replacement keeps the formatting of the text it replaced.
    expect(paperToMarkdown(docToJSON(doc))).toBe('Revenue grew **12%**.');
  });

  it('reports what it could not find instead of guessing', () => {
    const doc = docOf('Hello.');
    const [miss, badAnchor] = applyEditsToDoc(doc, [{ op: 'replace', find: 'nope', replace: 'x' }, { op: 'insert', markdown: 'x', after_block_id: 'missing' }], input('suggest'));
    expect(miss.ok).toBe(false);
    expect(badAnchor).toMatchObject({ ok: false, error: expect.stringContaining('No block missing') });
  });
});

describe('decidePaperAccess', () => {
  const paper = { userId: 'owner', viewAccess: 'private' as const, editAccess: 'private' as const };
  it('lets the owner do everything', () => {
    expect(decidePaperAccess(paper, 'owner')).toMatchObject({ isOwner: true, canEdit: true, canComment: true, canManage: true });
  });
  it('gives invited people their role and nobody else anything', () => {
    expect(decidePaperAccess(paper, 'u', 'viewer')).toMatchObject({ canView: true, canEdit: false, canComment: true });
    expect(decidePaperAccess(paper, 'u', 'editor')).toMatchObject({ canEdit: true, canManage: false });
    expect(decidePaperAccess(paper, 'u').canView).toBe(false);
  });
  it('opens an org paper to the org, and a public one read-only to anyone', () => {
    expect(decidePaperAccess({ ...paper, viewAccess: 'org' }, 'u')).toMatchObject({ canView: true, canEdit: false, canComment: true });
    expect(decidePaperAccess({ ...paper, editAccess: 'org' }, 'u').canEdit).toBe(true);
    expect(decidePaperAccess({ ...paper, viewAccess: 'public' }, null)).toMatchObject({ canView: true, canEdit: false, canComment: false });
  });
});

describe('paper assets', () => {
  it('trusts the bytes, not the name', () => {
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(new TextEncoder().encode('<svg onload="x">'))).toBeNull();
    expect(checkPaperAsset(new TextEncoder().encode('<svg/>'))).toMatchObject({ ok: false, status: 415 });
  });
});

describe('mentionsAgent', () => {
  it('finds @query (and the old @zidane) but not an email that starts with it', () => {
    expect(mentionsAgent('@query can you chart this?')).toBe(true);
    expect(mentionsAgent('thoughts, @Query?')).toBe(true);
    expect(mentionsAgent('@zidane still works')).toBe(true);
    expect(mentionsAgent('ask @query@acme.com')).toBe(false);
    expect(mentionsAgent('see @query.new for details')).toBe(false);
    expect(mentionsAgent('can you check this @query.')).toBe(true);
    expect(mentionsAgent('email me at me@query.io')).toBe(false);
  });
});

describe('refreshedPayload', () => {
  const result = { columns: ['plan', 'arr'], rows: [{ plan: 'Pro', arr: 2 }, { plan: 'Team', arr: 1 }], row_count: 2 };
  it('refreshes a SQL table and a story table from rows', () => {
    expect(refreshedPayload('table', null, result)).toMatchObject({ columns: ['plan', 'arr'], rowCount: 2 });
    const block: StoryBlock = { kind: 'table', table: { columns: [{ key: 'plan' }, { key: 'arr' }], rows: [] } };
    expect((refreshedPayload('story', block, result) as Extract<StoryBlock, { kind: 'table' }>).table.rows).toHaveLength(2);
  });
  it('refuses blocks whose figures were computed', () => {
    const kpis: StoryBlock = { kind: 'kpis', tiles: [{ label: 'ARR', value: 3 }] };
    expect(() => refreshedPayload('story', kpis, result)).toThrow(/ask query/);
  });
});
