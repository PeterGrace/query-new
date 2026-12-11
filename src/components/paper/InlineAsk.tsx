'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { ArrowUp, Check, Loader2, MessageSquare, Sparkles, X } from 'lucide-react';
import { listSuggestions, resolveSuggestions } from '@/lib/paper/suggestions';
import { cn } from '@/lib/utils';

// Notion-style "Ask query" at the cursor: a prompt under the block, the run's
// status in place, and its suggestions accepted or discarded together. The run
// itself is the paper chat's (a hidden PaperChatSidebar sends it), so it keeps
// the conversation and every tool.

export interface InlineAskTarget {
  /** The top-level block query writes after. */
  blockId: string | null;
  /** Asked on an empty first line: query writes at the start. */
  atStart: boolean;
  /** Selected text it is about, if any. */
  selection: string | null;
  /** Offset from the editor container's top. */
  top: number;
}

const BLOCK_ACTIONS = ['Continue writing', 'Summarize the paper so far', 'Add a chart that backs this up', 'Add KPI tiles for the key numbers'];
const SELECTION_ACTIONS = ['Improve the writing', 'Make it shorter', 'Check these numbers against the data', 'Explain this'];

function message(target: InlineAskTarget, text: string): string {
  if (target.selection) {
    return `About this passage in the paper${target.blockId ? ` (block [#${target.blockId}])` : ''}:\n\n> ${target.selection.replace(/\n/g, '\n> ')}\n\n${text}\n\nSuggest any change on that passage itself.`;
  }
  const where = target.atStart ? 'at the start of the paper (position "start")' : target.blockId ? `right after block [#${target.blockId}]` : 'at the end of the paper';
  return `${text}\n\n(Asked at the cursor: insert what you write ${where}.)`;
}

type Phase = 'prompt' | 'sent' | 'running' | 'done';

export function InlineAsk({ editor, container, target, agentBusy, runId, error = null, onSend, onOpenChat, onClose }: {
  editor: Editor;
  /** The editor's box: once sent, the bar docks to the bottom of the window over it, out of the way of what query writes. */
  container: React.RefObject<HTMLDivElement | null>;
  target: InlineAskTarget;
  agentBusy: boolean;
  /**
   * The paper chat's current run (useChat's activeRunId). The bar reviews
   * only the suggestions of the run it started. Without it: those that
   * appeared while it ran, frozen once it's done.
   */
  runId?: string | null;
  /**
   * The paper chat's error (useChat's), cleared as a send starts. The chat may
   * be hidden, so the bar says why its send was refused (run limits, no LLM).
   */
  error?: string | null;
  onSend: (message: string) => void;
  onOpenChat: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [phase, setPhase] = useState<Phase>('prompt');
  const [dock, setDock] = useState<{ left: number; width: number } | null>(null);
  const before = useRef<Set<string>>(new Set());
  const runAtSend = useRef<string | null>(null);
  const [ownRun, setOwnRun] = useState<string | null>(null);
  const [frozen, setFrozen] = useState<string[] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  // Why this bar's send never became a run, read once it's done. Only then:
  // the chat's one error is also set by another collaborator's run, or by the
  // dead run this bar's was queued behind, and by later runs.
  const [refusal, setRefusal] = useState<string | null>(null);

  // Follow the chat's busy flag: sent, then running, then done.
  useEffect(() => {
    const next = phase === 'sent' && agentBusy ? 'running' : phase === 'running' && !agentBusy ? 'done' : null;
    // The phase follows the chat run, an external system.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (next) setPhase(next);
    // No run reported since the send: the POST was refused.
    if (next === 'done') setRefusal(!ownRun && (runId ?? null) === runAtSend.current ? error : null);
  }, [agentBusy, phase, ownRun, runId, error]);

  // This run's suggestions: new since it was asked, and its own. Another
  // collaborator's run or an MCP client may suggest in the meantime, and a
  // later run while this bar is still open.
  const added = useEditorState({
    editor,
    selector: ({ editor: e }) => JSON.stringify(listSuggestions(e.state.doc).filter((s) => !before.current.has(s.id)).map((s) => [s.id, s.runId])),
  });
  const addedIds = useMemo(() => {
    if (frozen) return frozen;
    const all = JSON.parse(added || '[]') as Array<[string, string | null]>;
    return all.filter(([, run]) => runId === undefined || (ownRun !== null && run === ownRun)).map(([id]) => id);
  }, [added, frozen, runId, ownRun]);

  useEffect(() => {
    if (phase === 'prompt') return;
    // The run this bar started: the first the chat reports after the send, not one already going then.
    if (!ownRun && runId && runId !== runAtSend.current) setOwnRun(runId);
    // Follows the chat run, an external system, as the phase does.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (phase === 'done' && runId === undefined && !frozen) setFrozen(addedIds);
  }, [phase, runId, ownRun, frozen, addedIds]);

  const send = (prompt: string) => {
    const t = prompt.trim();
    if (!t) return;
    before.current = new Set(listSuggestions(editor.state.doc).map((s) => s.id));
    runAtSend.current = runId ?? null;
    const box = container.current?.getBoundingClientRect();
    if (box) setDock({ left: box.left, width: box.width });
    setPhase('sent');
    onSend(message(target, t));
  };

  // Show what it wrote once it's done.
  const shown = useRef(false);
  useEffect(() => {
    if (phase !== 'done' || shown.current || !addedIds.length) return;
    shown.current = true;
    const first = listSuggestions(editor.state.doc).find((s) => s.id === addedIds[0]);
    if (!first) return;
    const { node } = editor.view.domAtPos(first.from);
    (node instanceof HTMLElement ? node : node.parentElement)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [phase, addedIds, editor]);

  const resolve = (accept: boolean) => {
    if (addedIds.length) resolveSuggestions(editor, new Set(addedIds), accept);
    onClose();
  };

  const actions = target.selection ? SELECTION_ACTIONS : BLOCK_ACTIONS;

  return (
    <div
      className={cn('z-40 rounded-xl border border-violet-300/70 bg-popover text-popover-foreground shadow-lg dark:border-violet-500/40', dock ? 'fixed bottom-6' : 'absolute inset-x-0')}
      style={dock ? { left: dock.left, width: dock.width } : { top: target.top }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (phase === 'prompt') onClose();
        }
      }}
    >
      {phase === 'prompt' ? (
        <>
          <form className="flex items-center gap-2 px-3 py-2" onSubmit={(e) => { e.preventDefault(); send(text); }}>
            <Sparkles className="h-4 w-4 shrink-0 text-violet-600 dark:text-violet-300" />
            <input
              ref={input}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={target.selection ? 'Ask query to edit or check the selection…' : 'Ask query to write, chart or analyse…'}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
              aria-label="Ask query"
            />
            <button type="submit" disabled={!text.trim()} className="flex h-7 w-7 items-center justify-center rounded-full bg-violet-600 text-white disabled:opacity-40" aria-label="Send">
              <ArrowUp className="h-4 w-4" />
            </button>
          </form>
          <div className="flex flex-wrap gap-1.5 border-t px-3 py-2">
            {actions.map((a) => (
              <button key={a} type="button" onClick={() => send(a)} className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
                {a}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="flex items-center gap-2 px-3 py-2 text-sm">
          {phase === 'done' ? <Sparkles className="h-4 w-4 shrink-0 text-violet-600 dark:text-violet-300" /> : <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-600 dark:text-violet-300" />}
          <span className={cn('min-w-0 flex-1 truncate', phase === 'done' && !addedIds.length && refusal && 'text-destructive')} title={phase === 'done' && !addedIds.length && refusal ? refusal : undefined}>
            {phase !== 'done'
              ? `query is writing…${addedIds.length ? ` ${addedIds.length} suggestion${addedIds.length === 1 ? '' : 's'} so far` : ''}`
              : addedIds.length
                ? `query suggested ${addedIds.length} change${addedIds.length === 1 ? '' : 's'}`
                : refusal
                  ? `query couldn't do it: ${refusal}`
                  : 'query answered in the chat'}
          </span>
          <button type="button" onClick={onOpenChat} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
            <MessageSquare className="h-3.5 w-3.5" /> Chat
          </button>
          {phase === 'done' && addedIds.length > 0 ? (
            <>
              <button type="button" onClick={() => resolve(false)} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs hover:bg-accent">
                <X className="h-3.5 w-3.5" /> Discard
              </button>
              <button type="button" onClick={() => resolve(true)} className="flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-xs text-primary-foreground hover:bg-primary/90">
                <Check className="h-3.5 w-3.5" /> Accept all
              </button>
            </>
          ) : (
            <button type="button" onClick={onClose} className={cn('rounded-md p-1 text-muted-foreground hover:bg-accent', phase !== 'done' && 'opacity-60')} aria-label={phase === 'done' ? 'Close' : 'Hide (query keeps writing)'} title={phase === 'done' ? 'Close' : 'Hide (query keeps writing)'}>
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
