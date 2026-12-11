'use client';

import { useState } from 'react';
import { Code2, Database, Eye, SquareTerminal } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { WorkflowApp } from '@/hooks/useWorkflowApp';
import type { BuildActivity } from '@/lib/workflow-app/build-activity';
import { PreviewPane } from './PreviewPane';
import { CodePane } from './CodePane';
import { DataPane } from './DataPane';
import { ConsolePane } from './ConsolePane';
import { StatusPill } from './StatusPill';
import { SegmentedTabs } from './SegmentedTabs';

type Tab = 'preview' | 'code' | 'data' | 'console';

export interface WorkbenchProps {
  app: WorkflowApp;
  workflow: { id: string; name: string; description: string | null } | null;
  /** Builder progress, shown over the preview while the agent works. */
  build?: BuildActivity;
  onFixErrors?: (report: string) => void;
  onOpenChat?: (question: string, sessionUrl: string | null) => void;
  /** Right side of the tab bar (links, publish, …). */
  actions?: React.ReactNode;
  className?: string;
}

/** Preview / Code / Data / Console — the bolt-style right-hand pane. */
export function Workbench({ app, workflow, build, onFixErrors, onOpenChat, actions, className }: WorkbenchProps) {
  const [tab, setTab] = useState<Tab>('preview');
  // Mid-build errors are expected; only count them once the build settles.
  const errorCount = build?.active ? 0 : app.runtime.errors.length;
  const tabs = [
    { id: 'preview' as const, label: 'Preview', icon: Eye },
    { id: 'code' as const, label: 'Code', icon: Code2, badge: Object.keys(app.files).length || undefined },
    { id: 'data' as const, label: 'Data', icon: Database, badge: Object.keys(app.queries).length || undefined },
    {
      id: 'console' as const,
      label: errorCount ? <span className="text-destructive">Console · {errorCount}</span> : 'Console',
      icon: SquareTerminal,
    },
  ];

  return (
    <div className={cn('flex h-full min-h-0 flex-col bg-background', className)}>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-3 py-2">
        <SegmentedTabs value={tab} onChange={setTab} items={tabs} />
        <StatusPill state={app.runtime} className="hidden sm:inline-flex" />
        <div className="ml-auto flex max-w-full flex-wrap items-center gap-1.5">{actions}</div>
      </div>
      <div className="relative min-h-0 flex-1">
        {/* Preview stays mounted so the iframe (and app state) survives tab switches. */}
        <div
          aria-hidden={tab !== 'preview'}
          // Hidden, not unmounted: the iframe must survive tab switches. Nothing
          // inside may set `visibility: visible` inline or it bleeds through.
          className={cn('absolute inset-0', tab !== 'preview' && 'invisible pointer-events-none')}
        >
          <PreviewPane app={app} workflow={workflow} build={build} onFixErrors={onFixErrors} onOpenChat={onOpenChat} />
        </div>
        {/* Also kept mounted: unsaved Code-tab drafts live in CodePane. */}
        <div aria-hidden={tab !== 'code'} className={cn('absolute inset-0', tab !== 'code' && 'invisible pointer-events-none')}>
          <CodePane app={app} editable={app.canEdit && !!workflow} />
        </div>
        {tab === 'data' && (
          <div className="absolute inset-0">
            <DataPane app={app} workflowId={workflow?.id ?? null} />
          </div>
        )}
        {tab === 'console' && (
          <div className="absolute inset-0">
            <ConsolePane state={app.runtime} />
          </div>
        )}
      </div>
    </div>
  );
}
