'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { linkRemoteImages } from '@/lib/markdown/message-markdown';
import { cn } from '@/lib/utils';
import { ConnectionBadge } from '@/components/sql/ConnectionBadge';
import { countToolActivities, groupToolActivities, USER_NOTE, type ToolActivityGroup } from '@/lib/tool-activity';
import type { ToolActivity } from '@/types';

/**
 * Grouped tool steps for one level of a run. A `spawn` step renders as its own
 * collapsible row holding the sub-agent's steps (grouped the same way) and its
 * final report, so sub-agent work nests under the call that started it rather
 * than interleaving with the main agent's steps.
 */
export function ToolActivityTree({
  activities,
  renderIcon,
  rowClassName,
}: {
  activities: ToolActivity[];
  /** Leading icon for a row; defaults to a spinner / check / cross. */
  renderIcon?: (group: ToolActivityGroup) => React.ReactNode;
  rowClassName?: string;
}) {
  const icon = renderIcon ?? ((g: ToolActivityGroup) => <StepStatusIcon status={g.status} />);
  return (
    <>
      {groupToolActivities(activities).map((group) =>
        group.toolName === USER_NOTE ? (
          // A message sent into the run, where the agent read it.
          <div key={group.id} className={cn('flex items-start gap-2 text-xs', rowClassName)}>
            <NoteIcon className="h-3 w-3 mt-0.5 shrink-0" />
            <span className="italic line-clamp-2 min-w-0 break-words" title={group.items[0].label}>
              {noteSender(group.items[0])}: “{group.items[0].label}”
            </span>
          </div>
        ) : group.toolName === 'spawn' ? (
          <SubagentStep
            key={group.id}
            activity={group.items[0]}
            icon={icon(group)}
            renderIcon={renderIcon}
            rowClassName={rowClassName}
          />
        ) : (
          <div
            key={group.id}
            className={cn('flex items-center gap-2 text-xs', rowClassName, group.status === 'error' && ERROR_TEXT)}
          >
            {icon(group)}
            {/* Tool labels carry a fully-qualified table name; truncating to
                one line on a phone leaves `query_snow…` and no way to read
                the rest. */}
            <span className="line-clamp-2 sm:truncate min-w-0" title={group.items.map(stepTitle).join('\n')}>
              {group.status === 'running' && group.items.length > 1
                ? `${group.label} · ${group.doneCount}/${group.items.length} done`
                : group.status === 'error'
                ? `${group.label} failed`
                : group.label}
            </span>
            {stepConnections(group.items).map((id) => (
              <ConnectionBadge key={id} connectionId={id} />
            ))}
          </div>
        ),
      )}
    </>
  );
}

function SubagentStep({
  activity,
  icon,
  renderIcon,
  rowClassName,
}: {
  activity: ToolActivity;
  icon: React.ReactNode;
  renderIcon?: (group: ToolActivityGroup) => React.ReactNode;
  rowClassName?: string;
}) {
  const children = activity.children ?? [];
  const stepCount = countToolActivities(children);
  const running = activity.status === 'running';
  const failed = activity.status === 'error';
  return (
    // Uncontrolled and keyed by the call id, so the open/closed state survives
    // the re-renders every streamed event causes.
    <details className="group/subagent">
      <summary
        className={cn(
          'flex items-center gap-2 text-xs list-none cursor-pointer select-none [&::-webkit-details-marker]:hidden',
          rowClassName,
          failed && ERROR_TEXT,
        )}
      >
        {icon}
        <span className="truncate min-w-0" title={stepTitle(activity)}>
          {activity.label}
          {failed && ' failed'}
        </span>
        <span className="ml-auto shrink-0 flex items-center gap-1.5 text-placeholder">
          {stepCount > 0 && (
            <span>
              {stepCount} step{stepCount === 1 ? '' : 's'}
              {running && '…'}
            </span>
          )}
          <span className="group-open/subagent:rotate-180 transition-transform" aria-hidden>▾</span>
        </span>
      </summary>
      <div className="mt-1.5 ml-1.5 pl-3 border-l border-border space-y-1.5">
        {children.length === 0 && running && (
          <p className={cn('text-xs italic', rowClassName)}>Starting…</p>
        )}
        <ToolActivityTree activities={children} renderIcon={renderIcon} rowClassName={rowClassName} />
        {failed && activity.errorMessage && (
          <p className={cn('text-xs whitespace-pre-wrap break-words', ERROR_TEXT)}>{activity.errorMessage}</p>
        )}
        {activity.result && (
          <div className="mt-2 rounded-field border border-input bg-muted p-2.5 max-h-72 overflow-auto">
            <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Sub-agent report
            </p>
            <div className="prose prose-sm prose-neutral dark:prose-invert max-w-none min-w-0 break-words text-xs">
              <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[linkRemoteImages]}>{activity.result}</ReactMarkdown>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}

const ERROR_TEXT = 'text-status-error';

/** The connections a row's steps named, each once, in order. */
function stepConnections(items: ToolActivity[]): string[] {
  return [...new Set(items.flatMap((a) => (a.connection ? [a.connection] : [])))];
}

function stepTitle(a: ToolActivity): string {
  return a.errorMessage ? `${a.label}: ${a.errorMessage}` : a.label;
}

export function StepStatusIcon({ status }: { status: ToolActivity['status'] }) {
  if (status === 'running') {
    return (
      <svg className="h-3 w-3 animate-spin shrink-0 text-status-running" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
        <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
      </svg>
    );
  }
  if (status === 'error') {
    return (
      <svg className="h-3 w-3 shrink-0 text-status-error" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 6 6 18" />
        <path d="m6 6 12 12" />
      </svg>
    );
  }
  return (
    <svg className="h-3 w-3 shrink-0 text-green-500 dark:text-green-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function noteSender(note: ToolActivity): string {
  return note.senderEmail ? note.senderEmail.split('@')[0] : 'User';
}

/** A speech bubble: marks a message the user sent into a running reply. */
export function NoteIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}
