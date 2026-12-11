// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Editor } from '@tiptap/react';

/**
 * The inline bar's Accept all / Discard act on the run it started only: not
 * on what another collaborator's run or an MCP client suggests meanwhile,
 * nor on a later run's suggestions while the bar is still open.
 *
 * A run refused or failed says why in the bar: the chat that shows the error
 * is hidden.
 */

const h = vi.hoisted(() => ({ suggestions: [] as Array<{ id: string; runId: string | null }>, resolve: vi.fn() }));
vi.mock('@tiptap/react', () => ({
  useEditorState: ({ editor, selector }: { editor: unknown; selector: (s: { editor: unknown }) => unknown }) => selector({ editor }),
}));
vi.mock('@/lib/paper/suggestions', () => ({
  listSuggestions: () => h.suggestions.map((s) => ({ ...s, author: 'query', kinds: new Set(), from: 1, preview: '' })),
  resolveSuggestions: h.resolve,
}));

const { InlineAsk } = await import('./InlineAsk');

const editor = { state: { doc: {} }, view: { domAtPos: () => ({ node: document.createTextNode('') }) } } as unknown as Editor;
const target = { blockId: 'b1', atStart: false, selection: null, top: 0 };

function bar(props: { agentBusy: boolean; runId?: string | null; error?: string | null }) {
  return <InlineAsk editor={editor} container={{ current: null }} target={target} onSend={() => {}} onOpenChat={() => {}} onClose={() => {}} {...props} />;
}
const suggest = (id: string, runId: string | null) => h.suggestions.push({ id, runId });

beforeEach(() => {
  h.suggestions = [{ id: 'earlier', runId: 'r0' }];
  h.resolve.mockReset();
});
afterEach(cleanup);

describe('InlineAsk', () => {
  it("accepts its own run's suggestions only, with two other producers and a later run", () => {
    const { rerender } = render(bar({ agentBusy: false, runId: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue writing' }));
    // Running, its POST not in yet: another collaborator's run and an MCP client suggest.
    rerender(bar({ agentBusy: true, runId: null }));
    suggest('theirs', 'r-other');
    suggest('mcp', null);
    rerender(bar({ agentBusy: true, runId: null }));
    rerender(bar({ agentBusy: true, runId: 'r-mine' }));
    suggest('mine', 'r-mine');
    rerender(bar({ agentBusy: true, runId: 'r-mine' }));
    rerender(bar({ agentBusy: false, runId: null }));
    // The bar is still open when the next run suggests.
    rerender(bar({ agentBusy: true, runId: 'r-later' }));
    suggest('later', 'r-later');
    rerender(bar({ agentBusy: true, runId: 'r-later' }));

    expect(screen.queryByText('query suggested 1 change')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Accept all/ }));
    expect(h.resolve).toHaveBeenCalledWith(editor, new Set(['mine']), true);
  });

  it('takes the run it started, not one already going when it was sent', () => {
    const { rerender } = render(bar({ agentBusy: true, runId: 'r-before' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue writing' }));
    suggest('before', 'r-before');
    rerender(bar({ agentBusy: true, runId: 'r-before' }));
    rerender(bar({ agentBusy: true, runId: 'r-mine' }));
    suggest('mine', 'r-mine');
    rerender(bar({ agentBusy: false, runId: null }));
    fireEvent.click(screen.getByRole('button', { name: /Discard/ }));
    expect(h.resolve).toHaveBeenCalledWith(editor, new Set(['mine']), false);
  });

  it("says why when its run was refused or failed, not that query answered in the hidden chat", () => {
    const { rerender } = render(bar({ agentBusy: false, runId: null, error: 'An earlier failure' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue writing' }));
    // The run clears the chat's error as it starts.
    rerender(bar({ agentBusy: true, runId: null, error: null }));
    rerender(bar({ agentBusy: false, runId: null, error: 'Your organization has reached its run limit' }));
    expect(screen.queryByText("query couldn't do it: Your organization has reached its run limit")).not.toBeNull();
    expect(screen.queryByText('query answered in the chat')).toBeNull();
  });

  it("leaves another run's error to the chat once its own run started, and keeps what it said when one comes later", () => {
    const { rerender } = render(bar({ agentBusy: false, runId: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue writing' }));
    rerender(bar({ agentBusy: true, runId: 'r-mine' }));
    // The run it was queued behind was swept: its error lands in the chat's one error.
    rerender(bar({ agentBusy: false, runId: 'r-mine', error: 'Run interrupted — the process handling it went away' }));
    expect(screen.queryByText('query answered in the chat')).not.toBeNull();
    // Nor does a refused send's bar take a later run's error.
    cleanup();
    const second = render(bar({ agentBusy: false, runId: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue writing' }));
    second.rerender(bar({ agentBusy: true, runId: null }));
    second.rerender(bar({ agentBusy: false, runId: null, error: 'Refused' }));
    second.rerender(bar({ agentBusy: false, runId: null, error: 'A later failure' }));
    expect(screen.queryByText("query couldn't do it: Refused")).not.toBeNull();
  });

  it("not told the chat's run, freezes what appeared while it ran", () => {
    const { rerender } = render(bar({ agentBusy: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue writing' }));
    rerender(bar({ agentBusy: true }));
    suggest('during', 'r1');
    rerender(bar({ agentBusy: true }));
    rerender(bar({ agentBusy: false }));
    suggest('after', 'r2');
    rerender(bar({ agentBusy: false }));
    expect(screen.queryByText('query suggested 1 change')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Accept all/ }));
    expect(h.resolve).toHaveBeenCalledWith(editor, new Set(['during']), true);
  });
});
