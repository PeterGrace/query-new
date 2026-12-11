// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import type { ActiveDocument, Artifact } from '@/types';
import { useArtifactSqlUpdates } from './useArtifactSqlUpdates';

const artifact = (id: string, query: string): Artifact => ({
  id,
  session_id: 's1',
  message_id: 'm1',
  type: 'chart',
  title: id,
  data: { type: 'bar', data: [{ N: query.length }], xAxis: 'N', yAxis: 'N' },
  query,
  created_at: '2026-01-15T12:00:00Z',
});

const A1 = artifact('a1', 'SELECT 1');
const A2 = artifact('a2', 'SELECT 2');
const doc = (artifactId: string): ActiveDocument => ({ type: 'chart', title: artifactId, data: A1.data, artifactId });

function setup(activeDocument: ActiveDocument | null) {
  let list = [A1, A2];
  const setArtifacts = vi.fn((next: Artifact[] | ((prev: Artifact[]) => Artifact[])) => {
    list = typeof next === 'function' ? next(list) : next;
  });
  const showDocument = vi.fn();
  const { result, rerender } = renderHook(
    (props: { activeDocument: ActiveDocument | null }) =>
      useArtifactSqlUpdates({ artifacts: [A1, A2], setArtifacts, activeDocument: props.activeDocument, showDocument }),
    { initialProps: { activeDocument } },
  );
  return { result, rerender, showDocument, artifacts: () => list };
}

describe('useArtifactSqlUpdates', () => {
  afterEach(cleanup);

  it('finds the row of the artifact open in the side panel', () => {
    expect(setup(doc('a2')).result.current.activeArtifact).toBe(A2);
  });

  it('has no open artifact when the side panel is closed', () => {
    expect(setup(null).result.current.activeArtifact).toBeUndefined();
  });

  it('replaces the saved artifact in the list', () => {
    const { result, artifacts } = setup(null);
    const saved = artifact('a1', 'SELECT 10');
    result.current.onArtifactChange(saved);
    expect(artifacts()).toEqual([saved, A2]);
  });

  it('shows the fresh rows of the saved artifact when it is open', () => {
    const { result, showDocument } = setup(doc('a1'));
    const saved = artifact('a1', 'SELECT 10');
    result.current.onArtifactChange(saved);
    expect(showDocument).toHaveBeenCalledWith({ ...doc('a1'), data: saved.data });
  });

  // A run's handler is the one from the render in which Run was clicked.
  it('leaves the side panel alone when another artifact was opened while the run was in flight', () => {
    const { result, rerender, showDocument } = setup(doc('a1'));
    const handlerAtRun = result.current.onArtifactChange;
    rerender({ activeDocument: doc('a2') });
    handlerAtRun(artifact('a1', 'SELECT 10'));
    expect(showDocument).not.toHaveBeenCalled();
  });

  it('does not reopen the side panel when it was closed while the run was in flight', () => {
    const { result, rerender, showDocument } = setup(doc('a1'));
    const handlerAtRun = result.current.onArtifactChange;
    rerender({ activeDocument: null });
    handlerAtRun(artifact('a1', 'SELECT 10'));
    expect(showDocument).not.toHaveBeenCalled();
  });

  it('still saves the rows of a run that finished after the side panel was closed', () => {
    const { result, rerender, artifacts } = setup(doc('a1'));
    const handlerAtRun = result.current.onArtifactChange;
    rerender({ activeDocument: null });
    const saved = artifact('a1', 'SELECT 10');
    handlerAtRun(saved);
    expect(artifacts()).toEqual([saved, A2]);
  });

  it('leaves the side panel alone when another artifact is open', () => {
    const { result, showDocument } = setup(doc('a2'));
    result.current.onArtifactChange(artifact('a1', 'SELECT 10'));
    expect(showDocument).not.toHaveBeenCalled();
  });
});
