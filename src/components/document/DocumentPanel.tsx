'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ActiveDocument, ChartConfig, KPIConfig, TableData } from '@/types';
import { ChartView } from './ChartView';
import { TableView } from './TableView';
import { KPICard } from '@/components/dashboard/KPICard';
import { ReactionBar } from './ReactionBar';
import { CommentsPanel } from './CommentsPanel';

interface DocumentPanelProps {
  document: ActiveDocument;
  onClose: () => void;
  className?: string;
  hideHeader?: boolean;
  artifactId?: string;
  /** Shown under the artifact, e.g. its SQL panel. */
  footer?: ReactNode;
  /** A comment on the artifact to open its comments at (a notification's link). */
  focusCommentId?: string | null;
}

export function DocumentPanel({
  document,
  onClose,
  className,
  hideHeader,
  artifactId,
  footer,
  focusCommentId,
}: DocumentPanelProps) {
  return (
    <div
      className={cn(
        'flex flex-col h-full bg-background flex-shrink-0',
        !className?.includes('border-l-0') && 'border-l',
        className
      )}
    >
      {/* Header */}
      {!hideHeader && (
        <div className="flex items-center justify-between px-4 py-3 border-b flex-shrink-0">
          <h2 className="font-semibold truncate">
            {document.title || getDefaultTitle(document.type)}
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose}>
            <CloseIcon className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Content - only scrolls when content overflows */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <div className="p-3 sm:p-4 min-w-0">
          {document.type === 'chart' && (
            <ChartView
              config={document.data as ChartConfig}
            />
          )}
          {document.type === 'table' && (
            <TableView data={document.data as TableData} />
          )}
          {document.type === 'kpi' && (
            <div className="min-h-40 rounded-lg border bg-card">
              <KPICard config={document.data as KPIConfig} />
            </div>
          )}
          {document.type === 'document' && (
            <div className="prose dark:prose-invert max-w-none">
              <pre className="whitespace-pre-wrap">
                {JSON.stringify(document.data, null, 2)}
              </pre>
            </div>
          )}
          {footer}
        </div>

        {/* Reaction Bar */}
        <div className="px-4 pb-2">
          <ReactionBar artifactId={artifactId} />
        </div>
      </div>

      {/* Comments Panel (collapsible) */}
      <CommentsPanel artifactId={artifactId} focusCommentId={focusCommentId} />
    </div>
  );
}

function getDefaultTitle(type: string): string {
  switch (type) {
    case 'chart':
      return 'Chart';
    case 'table':
      return 'Data Table';
    case 'kpi':
      return 'KPI';
    case 'document':
      return 'Document';
    default:
      return 'Document';
  }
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
