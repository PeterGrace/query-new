'use client';

import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { BarChart3, Code2, Loader2, Play, RefreshCw, Sparkles, Table2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ChartView } from '@/components/document/ChartView';
import { StoryBlockView } from '@/components/story/StoryBlockView';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format-date';
import { cn } from '@/lib/utils';
import type { ChartConfig } from '@/types';
import type { StoryBlock } from '@/lib/story/types';
import { isReadablePayload } from '@/lib/paper/payload';
import type { DataBlockAttrs, PaperTableResult, SuggestionAttr } from '@/lib/paper/types';
import { BlockErrorBoundary, UnreadableBlock } from './BlockErrorBoundary';
import { usePaperContext } from './PaperContext';
import { BlockSuggestionBar } from './SuggestionBar';

/** When each editor's own slash command inserted a SQL block, for its composer to take the focus. */
const sqlFocusRequests = new WeakMap<Editor, number>();
const SQL_FOCUS_WINDOW_MS = 2000;

/**
 * The next SQL block this editor mounts (the one its slash command inserts)
 * focuses its composer. Not on mount: a block another editor inserted mounts
 * in every open tab, and would take the keyboard from whoever is typing.
 */
export function requestSqlComposerFocus(editor: Editor): void {
  sqlFocusRequests.set(editor, Date.now());
}

function claimSqlComposerFocus(editor: Editor): boolean {
  const at = sqlFocusRequests.get(editor);
  sqlFocusRequests.delete(editor);
  return at !== undefined && Date.now() - at < SQL_FOCUS_WINDOW_MS;
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function ResultTable({ result }: { result: PaperTableResult }) {
  return (
    <div className="max-h-96 overflow-auto rounded-md border">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-muted/80 backdrop-blur">
          <tr>
            {result.columns.map((c) => (
              <th key={c} className="whitespace-nowrap px-3 py-1.5 text-left font-medium text-muted-foreground">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, i) => (
            <tr key={i} className="border-t">
              {result.columns.map((c) => (
                <td key={c} className={cn('whitespace-nowrap px-3 py-1', typeof row[c] === 'number' && 'text-right tabular-nums')}>{formatCell(row[c])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {(result.truncated || result.rowCount > result.rows.length) && (
        <p className="border-t px-3 py-1 text-xs text-muted-foreground">Showing {result.rows.length} of {result.rowCount.toLocaleString()} rows</p>
      )}
    </div>
  );
}

/** A table result as a bar chart: the first column across, every numeric column up. */
function chartFromTable(result: PaperTableResult, title: string | null): ChartConfig | null {
  const [x, ...rest] = result.columns;
  const numeric = rest.filter((c) => result.rows.some((r) => typeof r[c] === 'number'));
  if (!x || numeric.length === 0) return null;
  return { type: 'bar', data: result.rows as ChartConfig['data'], xAxis: x, yAxis: numeric.length === 1 ? numeric[0] : numeric, title: title ?? undefined };
}

export function DataBlockView(props: NodeViewProps) {
  return (
    <BlockErrorBoundary resetKey={props.node} fallback={<NodeViewWrapper className="my-4" data-drag-handle><UnreadableBlock /></NodeViewWrapper>}>
      <PaperDataBlockView {...props} />
    </BlockErrorBoundary>
  );
}

function PaperDataBlockView({ node, editor, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const { paperId, canEdit, canRun, askQuery, resolveSuggestion } = usePaperContext();
  const attrs = node.attrs as DataBlockAttrs & { suggestion?: SuggestionAttr | null };
  const [running, setRunning] = useState(false);
  const [editingSql, setEditingSql] = useState(attrs.kind === 'table' && !attrs.payload);
  const [sqlDraft, setSqlDraft] = useState(attrs.sql ?? '');
  const composer = useRef<HTMLTextAreaElement>(null);
  /** The SQL button opened the composer here. */
  const openedHere = useRef(false);
  useEffect(() => {
    if (!editingSql) return;
    if (openedHere.current || claimSqlComposerFocus(editor)) composer.current?.focus();
    openedHere.current = false;
  }, [editingSql, editor]);

  const run = async (sql: string) => {
    if (!sql.trim()) return;
    setRunning(true);
    try {
      const res = await fetch(`/api/papers/${paperId}/blocks/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql, kind: attrs.kind, payload: attrs.payload, artifactId: attrs.artifactId, connectionId: attrs.connectionId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Query failed');
      updateAttributes({ payload: data.payload, sql, artifactId: data.artifactId, connectionId: data.connectionId, refreshedAt: data.refreshedAt });
      setEditingSql(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Query failed');
    } finally {
      setRunning(false);
    }
  };

  // The shared document can hold any JSON here: an editor's update isn't checked against the block's kind.
  const readable = !attrs.unreadable && isReadablePayload(attrs.kind, attrs.payload);
  const title = attrs.title ?? (readable ? (attrs.payload as { title?: string } | null)?.title : null) ?? null;
  const suggestion = attrs.suggestion ?? null;

  let body: React.ReactNode;
  if (!readable) {
    body = <UnreadableBlock />;
  } else if (attrs.kind === 'chart' && attrs.payload) {
    body = <ChartView config={attrs.payload as ChartConfig} inline />;
  } else if (attrs.kind === 'story' && attrs.payload) {
    body = <StoryBlockView block={attrs.payload as StoryBlock} />;
  } else if (attrs.kind === 'table' && attrs.payload) {
    body = <ResultTable result={attrs.payload as PaperTableResult} />;
  } else {
    body = <p className="py-6 text-center text-sm text-muted-foreground">{attrs.kind === 'table' ? 'Write a query and run it' : 'Nothing to show'}</p>;
  }

  return (
    <NodeViewWrapper
      className={cn(
        'paper-data-block group/block relative my-4 rounded-lg',
        // A story block draws its own card; charts and tables get one here.
        attrs.kind === 'story' && !suggestion ? 'border border-transparent' : 'border bg-card',
        selected && 'ring-2 ring-ring',
        suggestion?.kind === 'insert' && 'border-violet-400/70 ring-1 ring-violet-300/50',
        suggestion?.kind === 'delete' && 'border-red-400/70 opacity-60',
      )}
      data-drag-handle
    >
      {suggestion && <BlockSuggestionBar kind={suggestion.kind} author={suggestion.author} canEdit={canEdit} onResolve={(accept) => resolveSuggestion(suggestion.id, accept)} />}
      <div contentEditable={false} className={attrs.kind === 'story' && !suggestion ? 'py-1' : 'p-3'}>
        {editingSql && canEdit ? (
          <div className="mb-3 space-y-2">
            <textarea
              ref={composer}
              value={sqlDraft}
              onChange={(e) => setSqlDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void run(sqlDraft);
                }
                e.stopPropagation();
              }}
              placeholder="SELECT …"
              spellCheck={false}
              rows={Math.min(14, Math.max(4, sqlDraft.split('\n').length + 1))}
              className="w-full resize-y rounded-md border bg-muted/40 p-2 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={() => run(sqlDraft)} disabled={running || !sqlDraft.trim() || !canRun}>
                {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Run
              </Button>
              <span className="text-xs text-muted-foreground">⌘↵ to run · read-only queries only</span>
              {attrs.payload != null && (
                <Button size="sm" variant="ghost" onClick={() => setEditingSql(false)}>Cancel</Button>
              )}
            </div>
          </div>
        ) : null}
        {body}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            {attrs.kind === 'table' ? <Table2 className="h-3 w-3" /> : <BarChart3 className="h-3 w-3" />}
            {attrs.refreshedAt ? `Data as of ${formatDate(attrs.refreshedAt)}` : 'Snapshot'}
          </span>
          {!attrs.sql && attrs.kind !== 'table' && canEdit && <span>No saved SQL: ask query to refresh it</span>}
          <span className="flex-1" />
          {canEdit && (
            <span className="flex items-center gap-1 opacity-100 transition-opacity md:opacity-0 md:group-hover/block:opacity-100 md:group-focus-within/block:opacity-100">
              {attrs.sql && (
                <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={running || !canRun} onClick={() => run(attrs.sql!)} title="Re-run the query behind this block">
                  <RefreshCw className={cn('h-3 w-3', running && 'animate-spin')} /> Refresh
                </Button>
              )}
              {(attrs.kind === 'table' || attrs.sql) && (
                <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => { setSqlDraft(attrs.sql ?? ''); openedHere.current = !editingSql; setEditingSql((v) => !v); }}>
                  <Code2 className="h-3 w-3" /> SQL
                </Button>
              )}
              {attrs.kind === 'table' && readable && attrs.payload && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={() => {
                    const chart = chartFromTable(attrs.payload as PaperTableResult, title);
                    if (!chart) return toast.error('Needs a label column and a numeric column');
                    updateAttributes({ kind: 'chart', payload: chart });
                  }}
                >
                  <BarChart3 className="h-3 w-3" /> Chart it
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                disabled={!canRun}
                onClick={() => askQuery(`Look at the ${attrs.kind === 'table' ? 'table' : 'chart'} "${title ?? 'untitled'}" in this paper${attrs.sql ? ` (its SQL:\n\`\`\`sql\n${attrs.sql}\n\`\`\`\n)` : ''}. Explain what it shows and suggest a sentence for the paper.`)}
              >
                <Sparkles className="h-3 w-3" /> Explain
              </Button>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => deleteNode()} title="Remove block">
                <Trash2 className="h-3 w-3" />
              </Button>
            </span>
          )}
        </div>
      </div>
    </NodeViewWrapper>
  );
}
