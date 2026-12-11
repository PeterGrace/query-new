// @vitest-environment jsdom
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { ConfigCodeEditor, type ConfigCodeEditorHandle } from './ConfigCodeEditor';

/**
 * The real CodeMirror in jsdom, which has no layout: scrolling itself can't be
 * observed, but when a line asked for before CodeMirror loaded is applied can.
 */

afterEach(cleanup);

// jsdom's Range has no geometry; CodeMirror measures with it when it scrolls.
const noRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const TEXT = 'cubes:\n  - name: A\nglossary:\n  - term: ARR\n';

describe('ConfigCodeEditor goToLine', () => {
  it('holds a line asked for before CodeMirror loads, and moves to it in a frame after the loaded render', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    const ref = createRef<ConfigCodeEditorHandle>();
    const { container } = render(<ConfigCodeEditor ref={ref} value={TEXT} language="yaml" readOnly ariaLabel="semantic.yaml" />);
    ref.current!.goToLine(3);
    await waitFor(() => expect(container.querySelector('.cm-content')).toBeTruthy());
    // Loaded and rendered, the move waits for the frame: before it, the host had no height to scroll.
    await waitFor(() => expect(frames.length).toBeGreaterThan(0));
    expect(container.querySelector('.cm-activeLine')?.textContent).toBe('cubes:');
    // CodeMirror queues its own measuring frames too: run them all.
    for (const frame of frames.splice(0)) frame(0);
    await waitFor(() => expect(container.querySelector('.cm-activeLine')?.textContent).toBe('glossary:'));
    vi.restoreAllMocks();
  });
});
