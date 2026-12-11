// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Artifact } from '@/types';

/**
 * ArtifactSqlPanel keeps sql-formatter out of the chat bundle: it loads it on
 * the first Format click. A file of its own, so no other test can have loaded
 * the module before this one counts.
 */

vi.mock('@/components/sql/SqlEditor', () => ({
  SqlEditor: ({ value, ariaLabel }: { value: string; ariaLabel?: string }) => <textarea aria-label={ariaLabel} value={value} readOnly />,
}));

const formatter = vi.hoisted(() => ({ loads: 0 }));
vi.mock('sql-formatter', async (importOriginal) => {
  formatter.loads += 1;
  return importOriginal();
});

const { ArtifactSqlPanel } = await import('./ArtifactSqlPanel');

const ARTIFACT: Artifact = {
  id: 'a1',
  session_id: 's1',
  message_id: 'm1',
  type: 'chart',
  title: 'ARR',
  data: { type: 'bar', data: [], xAxis: 'MONTH', yAxis: 'ARR' },
  query: 'SELECT month, arr FROM t',
  query_params: { limit: 500 },
  created_at: '2026-01-15T12:00:00Z',
};

afterEach(cleanup);

it('loads sql-formatter on the first Format click, not with the panel', async () => {
  render(<ArtifactSqlPanel sessionId="s1" artifact={ARTIFACT} canEdit />);
  fireEvent.click(screen.getByRole('button', { name: /SQL/ }));
  expect(formatter.loads).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: 'Format' }));
  // The formatted SQL, not just the load: the format must settle inside the test.
  await vi.waitFor(() => expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('SELECT\n  month,\n  arr\nFROM\n  t'));
  expect(formatter.loads).toBe(1);
});
