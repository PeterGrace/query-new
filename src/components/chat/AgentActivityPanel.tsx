'use client';

import { useEffect, useRef, useState } from 'react';
import { ToolActivity } from '@/types';
import { cn } from '@/lib/utils';
import { groupToolActivities, USER_NOTE, type ToolActivityGroup } from '@/lib/tool-activity';
import { canonicalToolName, RUN_SQL_TOOL } from '@/lib/agent/tool-names';
import { ToolActivityTree, StepStatusIcon, NoteIcon, noteSender } from './ToolActivityTree';

interface AgentActivityPanelProps {
  isLoading: boolean;
  thinking: string | undefined;
  toolActivities: ToolActivity[];
  onClose: () => void;
  className?: string;
  createdWorkflowUrl?: string | null;
}

// Tool name → emoji/label for richer step display
function toolIcon(toolName: string): string {
  switch (canonicalToolName(toolName)) {
    case 'list_tables': return '📋';
    case 'describe_table': return '🔍';
    case RUN_SQL_TOOL: return '❄️';
    case 'generate_chart': return '📊';
    case 'execute_python': return '🐍';
    case 'fetch_url': return '🌐';
    case 'deep_research': return '🔬';
    case 'review_analysis': return '✅';
    case 'get_dbt_file':
    case 'search_dbt_code':
    case 'get_model_lineage': return '📦';
    case 'create_workflow': return '🏗️';
    case 'update_workflow': return '✏️';
    case 'list_available_tools': return '🗂️';
    case 'spawn': return '🤖';
    default: return '⚙️';
  }
}

export function AgentActivityPanel({
  isLoading,
  thinking,
  toolActivities,
  onClose,
  className,
  createdWorkflowUrl,
}: AgentActivityPanelProps) {
  const thinkingRef = useRef<HTMLDivElement>(null);
  const [showThinking, setShowThinking] = useState(true);

  // Auto-scroll thinking area as content streams in
  useEffect(() => {
    if (thinkingRef.current) {
      thinkingRef.current.scrollTop = thinkingRef.current.scrollHeight;
    }
  }, [thinking]);

  const hasContent = (thinking && thinking.length > 0) || toolActivities.length > 0;

  return (
    <div
      className={cn(
        'flex flex-col border-l bg-background',
        className,
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b shrink-0">
        <div className="flex items-center gap-2">
          {isLoading ? (
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-status-running opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-status-running" />
            </span>
          ) : (
            <span className="h-2 w-2 rounded-full bg-green-500" />
          )}
          <span className="text-sm font-medium">
            {isLoading ? 'Working…' : 'Done'}
          </span>
        </div>
        <button
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground p-1 rounded transition-colors"
          aria-label="Close activity panel"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        {!hasContent && isLoading && (
          <div className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
            <ThinkingDots />
            Thinking…
          </div>
        )}

        {/* Tool steps timeline */}
        {toolActivities.length > 0 && (
          <div className="px-4 py-3 space-y-0.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
              Steps
            </p>
            {groupToolActivities(toolActivities).map((group, i, groups) => (
              <StepRow
                key={group.id}
                activity={group}
                isLast={i === groups.length - 1}
                isLoading={isLoading}
              />
            ))}
          </div>
        )}

        {/* Agent created CTA */}
        {createdWorkflowUrl && !isLoading && (
          <div className="px-4 pb-4">
            <a
              href={createdWorkflowUrl}
              className="flex items-center justify-between w-full px-4 py-3 rounded-lg bg-primary text-primary-foreground font-medium text-sm hover:bg-primary/90 transition-colors"
            >
              <span>Open your agent</span>
              <ArrowRightIcon className="h-4 w-4" />
            </a>
          </div>
        )}

        {/* Thinking */}
        {thinking && thinking.length > 0 && (
          <div className="px-4 pb-4">
            <button
              onClick={() => setShowThinking((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2 hover:text-foreground transition-colors"
            >
              <ChevronIcon
                className={cn('h-3 w-3 transition-transform', showThinking && 'rotate-90')}
              />
              Thinking
            </button>
            {showThinking && (
              <div
                ref={thinkingRef}
                className="rounded-lg bg-muted/50 p-3 max-h-80 overflow-y-auto"
              >
                <pre className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed font-sans">
                  {thinking}
                  {isLoading && (
                    <span className="inline-block w-1.5 h-3.5 bg-muted-foreground/60 animate-pulse ml-0.5 align-middle" />
                  )}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function StepRow({
  activity,
  isLast,
  isLoading,
}: {
  activity: ToolActivityGroup;
  isLast: boolean;
  isLoading: boolean;
}) {
  const isRunning = activity.status === 'running';
  const isError = activity.status === 'error';

  if (activity.toolName === USER_NOTE) {
    const note = activity.items[0];
    return (
      <div className="flex gap-3 py-1.5">
        <div className="flex flex-col items-center shrink-0 pt-0.5">
          <div className="flex items-center justify-center w-6 h-6 rounded-full bg-muted text-muted-foreground shrink-0">
            <NoteIcon className="h-3 w-3" />
          </div>
          {!isLast && <div className="w-px flex-1 mt-1 bg-border min-h-[8px]" />}
        </div>
        <div className="flex-1 min-w-0 pb-1">
          <p className="text-[11px] text-muted-foreground">{noteSender(note)} added</p>
          <p className="text-xs leading-relaxed text-foreground whitespace-pre-wrap break-words line-clamp-4" title={note.label}>
            {note.label}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex gap-3 py-1.5">
      {/* Timeline connector */}
      <div className="flex flex-col items-center shrink-0 pt-0.5">
        <div
          className={cn(
            'flex items-center justify-center w-6 h-6 rounded-full text-sm shrink-0',
            isRunning
              ? 'bg-status-running/15'
              : isError
              ? 'bg-red-100 dark:bg-red-950'
              : 'bg-green-100 dark:bg-green-950',
          )}
        >
          {isRunning ? (
            <span className="animate-spin text-status-running">
              <SpinnerIcon className="h-3 w-3" />
            </span>
          ) : isError ? (
            <span className="text-red-600 dark:text-red-400">
              <ErrorIcon className="h-3 w-3" />
            </span>
          ) : (
            <span className="text-green-600 dark:text-green-400">
              <CheckIcon className="h-3 w-3" />
            </span>
          )}
        </div>
        {!isLast && (
          <div className="w-px flex-1 mt-1 bg-border min-h-[8px]" />
        )}
      </div>

      {/* Step label */}
      <div className="flex-1 min-w-0 pb-1">
        {activity.toolName === 'spawn' ? (
          // Sub-agent: a collapsible row with its own nested steps + report.
          // The timeline dot already carries the spawn's status.
          <ToolActivityTree
            activities={activity.items}
            rowClassName={isRunning ? 'text-foreground' : 'text-muted-foreground'}
            renderIcon={(g) =>
              g.id === activity.id ? (
                <span className="text-sm leading-none">{toolIcon('spawn')}</span>
              ) : (
                <span className="flex items-center gap-1 shrink-0">
                  <StepStatusIcon status={g.status} />
                  <span className="text-sm leading-none">{toolIcon(g.toolName)}</span>
                </span>
              )
            }
          />
        ) : (
        <div className="flex items-baseline gap-1.5">
          <span className="text-sm leading-none">{toolIcon(activity.toolName)}</span>
          <span
            className={cn(
              'text-xs leading-relaxed',
              isRunning ? 'text-foreground' : isError ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground',
            )}
            title={activity.items.map((i) => (i.errorMessage ? `${i.label}: ${i.errorMessage}` : i.label)).join('\n')}
          >
            {isRunning && activity.items.length > 1
              ? `${activity.label} · ${activity.doneCount}/${activity.items.length} done`
              : activity.label}
            {isError && ' failed'}
            {isRunning && isLoading && (
              <ThinkingDots className="ml-1 inline-flex" />
            )}
          </span>
        </div>
        )}
      </div>
    </div>
  );
}

function ThinkingDots({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)}>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="w-1 h-1 rounded-full bg-muted-foreground/60 animate-bounce"
          style={{ animationDelay: `${i * 150}ms` }}
        />
      ))}
    </span>
  );
}

function SpinnerIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function ErrorIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function CloseIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function ArrowRightIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}
