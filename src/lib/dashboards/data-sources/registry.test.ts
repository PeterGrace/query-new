import { describe, it, expect, vi } from 'vitest';
import { objectRows } from './adapter';
import {
  DASHBOARD_DATA_SOURCES,
  DASHBOARD_DATA_SOURCE_TOOLS,
  getDataSourceAdapter,
} from './registry';

// The build's pack connectors are a neutral pack's (example-db), whatever pack it compiles in.
vi.mock('@org-pack/connectors', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('@org-pack/connector-prompts', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('#org-pack/connector-config', () => import('@/lib/org-config/__fixtures__/example-pack'));

describe('registry lookup', () => {
  it('exposes a tool-name list that matches the adapter map keys', () => {
    expect([...DASHBOARD_DATA_SOURCE_TOOLS].sort()).toEqual(
      Object.keys(DASHBOARD_DATA_SOURCES).sort(),
    );
  });

  it('includes the expected data-source tools', () => {
    expect(DASHBOARD_DATA_SOURCE_TOOLS).toEqual(
      expect.arrayContaining([
        'query_example_db',
        'mintlify_get_page_views',
        'mintlify_get_unique_visitors',
        'list_recent_conversations',
      ]),
    );
  });

  it('resolves a known tool and returns undefined for an unknown one', () => {
    expect(getDataSourceAdapter('query_example_db')?.tool).toBe('query_example_db');
    expect(getDataSourceAdapter('not_a_real_tool')).toBeUndefined();
  });

  it('marks the Front conversations source as rate-limited', () => {
    expect(getDataSourceAdapter('list_recent_conversations')?.rateLimited).toBe(true);
    expect(getDataSourceAdapter('query_example_db')?.rateLimited).toBeFalsy();
  });
});

describe('normalize (columns + array rows → objects)', () => {
  it('zips a column header onto array-of-array rows for a pack connector', () => {
    const adapter = getDataSourceAdapter('query_example_db')!;
    const out = adapter.normalize({
      columns: ['model_name', 'cost'],
      rows: [
        ['opus', 100],
        ['sonnet', 40],
      ],
    });
    expect(out).toEqual({
      columns: ['model_name', 'cost'],
      rows: [
        { model_name: 'opus', cost: 100 },
        { model_name: 'sonnet', cost: 40 },
      ],
    });
  });

  it('fills missing cells with null and tolerates absent rows', () => {
    const adapter = getDataSourceAdapter('mintlify_get_page_views')!;
    const out = adapter.normalize({ columns: ['path', 'views'], rows: [['/docs']] });
    expect(out.rows).toEqual([{ path: '/docs', views: null }]);

    const empty = adapter.normalize({ columns: ['path'] });
    expect(empty.rows).toEqual([]);
  });
});

describe('normalize (object rows)', () => {
  // No built-in source returns object rows; a pack connector's adapter uses objectRows.
  it('derives the union of keys as the column list for object rows', () => {
    const out = objectRows([
      { a: 1, b: 2 },
      { b: 3, c: 4 },
    ]);
    expect(out.columns).toEqual(['a', 'b', 'c']);
    expect(out.rows).toHaveLength(2);
  });
});

describe('normalize (Front conversations)', () => {
  const adapter = () => getDataSourceAdapter('list_recent_conversations')!;

  it('flattens scalar fields, assignee name, and tag count into one row', () => {
    const out = adapter().normalize({
      conversations: [
        {
          id: 'cnv_1',
          subject: 'Help',
          status: 'open',
          assignee: { first_name: 'Ada', last_name: 'Lovelace' },
          tags: [{ name: 'urgent' }, { name: 'billing' }],
        },
      ],
    });
    expect(out.rows[0]).toMatchObject({
      id: 'cnv_1',
      subject: 'Help',
      status: 'open',
      assignee: 'Ada Lovelace',
      tag_count: 2,
    });
  });

  it('falls back to the assignee id when no name, and null when unassigned', () => {
    const out = adapter().normalize({
      conversations: [
        { id: 'a', assignee: { id: 'tea_1' } },
        { id: 'b', assignee: null },
      ],
    });
    expect(out.rows[0].assignee).toBe('tea_1');
    expect(out.rows[1].assignee).toBeNull();
    expect(out.rows[1].tag_count).toBe(0);
  });

  it('drops non-scalar conversation fields', () => {
    const out = adapter().normalize({
      conversations: [{ id: 'a', metadata: { nested: true }, count: 5 }],
    });
    expect(out.rows[0]).not.toHaveProperty('metadata');
    expect(out.rows[0].count).toBe(5);
  });
});
