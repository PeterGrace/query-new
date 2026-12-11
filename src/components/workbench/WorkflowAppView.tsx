'use client';

import Link from 'next/link';
import { MessageSquare, PencilRuler } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useWorkflowApp } from '@/hooks/useWorkflowApp';
import { PreviewPane } from './PreviewPane';
import { Workbench } from './Workbench';
import { StatusPill } from './StatusPill';
import { ShareAppButton } from '@/components/apps/ShareAppDialog';
import { AppBookmarkButton } from '@/components/apps/AppBookmarkButton';

interface Props {
  workflow: { id: string; name: string; description: string | null };
  canEdit: boolean;
  /** Whether the viewer has it in My Apps; omitted for its owner, whose it already is. */
  bookmarked?: boolean;
  onBookmarkChange?: (id: string, bookmarked: boolean) => void;
  onShowChat: () => void;
  /**
   * The app called openInChat(question). `sessionUrl` is the chat its asks
   * ran in (null before the first ask) — continue there rather than re-asking.
   */
  onOpenChat: (question: string, sessionUrl: string | null) => void;
  leading?: React.ReactNode;
}

/**
 * A workflow's app as its primary surface. Viewers get the app full-bleed;
 * editors get the full workbench (code, data, console) plus a jump into the
 * builder.
 */
export function WorkflowAppView({ workflow, canEdit, bookmarked, onBookmarkChange, onShowChat, onOpenChat, leading }: Props) {
  const app = useWorkflowApp(workflow.id);

  const actions = (
    <>
      {bookmarked !== undefined && <AppBookmarkButton appId={workflow.id} initial={bookmarked} onChange={onBookmarkChange} />}
      <ShareAppButton workflowId={workflow.id} name={workflow.name} />
      <Button variant="ghost" size="sm" onClick={onShowChat}>
        <MessageSquare /> Chat
      </Button>
      {canEdit && (
        <Link href={`/double-agent?workflow=${workflow.id}`}>
          <Button variant="outline" size="sm">
            <PencilRuler /> Edit in builder
          </Button>
        </Link>
      )}
    </>
  );

  if (canEdit) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {leading && <div className="flex items-center gap-2 border-b px-3 py-2">{leading}</div>}
        <Workbench app={app} workflow={workflow} onOpenChat={onOpenChat} actions={actions} className="flex-1" />
      </div>
    );
  }

  return (
    // min-w-0: a flex item in the page's row, else it grows to its header's content past a phone's edge.
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b px-3 py-2">
        {leading}
        {/* The name gives way on a phone, so the actions stay on screen. */}
        <span className="min-w-0 truncate text-sm font-medium">{workflow.name}</span>
        <StatusPill state={app.runtime} />
        <div className="ml-auto flex shrink-0 items-center gap-1.5">{actions}</div>
      </header>
      <div className="min-h-0 flex-1">
        <PreviewPane app={app} workflow={workflow} onOpenChat={onOpenChat} chrome={false} />
      </div>
    </div>
  );
}
