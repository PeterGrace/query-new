// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Artifact } from '@/types';

/**
 * A Format still loading sql-formatter when the panel unmounts. A file of its
 * own: the module loads once per file, and here it must load behind the gate.
 */

vi.mock('@/components/sql/SqlEditor', () => ({ SqlEditor: () => null }));

const formatter = vi.hoisted(() => {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { loading: false, gate, open };
});
vi.mock('sql-formatter', async (importOriginal) => {
  formatter.loading = true;
  await formatter.gate;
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

it('sets no state when the panel unmounts while sql-formatter loads', async () => {
  const { unmount } = render(<ArtifactSqlPanel sessionId="s1" artifact={ARTIFACT} canEdit />);
  fireEvent.click(screen.getByRole('button', { name: /SQL/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Format' }));
  await vi.waitFor(() => expect(formatter.loading).toBe(true));
  unmount();

  // As after the environment's teardown, where the flake hit: a state update
  // reaches for `window` and throws, rejecting the click handler's promise.
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')!;
  Reflect.deleteProperty(globalThis, 'window');
  try {
    formatter.open();
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    Object.defineProperty(globalThis, 'window', descriptor);
    process.off('unhandledRejection', onRejection);
  }
  expect(rejections).toEqual([]);
});
