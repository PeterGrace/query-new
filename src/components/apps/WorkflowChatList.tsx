'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { Pencil, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/format-date';

export interface WorkflowChatSummary {
  id: string;
  title: string | null;
  updatedAt: string;
}

/**
 * The chats in an app's left rail. Links always open the *chat* (the app has
 * its own toggle); titles are renameable inline and chats deletable, like the
 * main history sidebar. The current chat is shown even before its first
 * message (the list API omits empty chats).
 */
export function WorkflowChatList({
  workflowId,
  currentId,
  chats,
  onRenamed,
  onDeleted,
}: {
  workflowId: string;
  currentId: string;
  chats: WorkflowChatSummary[];
  onRenamed: (id: string, title: string) => void;
  onDeleted: (id: string) => void;
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const list = chats.some((c) => c.id === currentId)
    ? chats
    : [{ id: currentId, title: null, updatedAt: new Date().toISOString() }, ...chats];

  const startRename = (e: React.MouseEvent, chat: WorkflowChatSummary) => {
    e.preventDefault();
    e.stopPropagation();
    setRenamingId(chat.id);
    setDraft(chat.title ?? '');
    setTimeout(() => inputRef.current?.select(), 0);
  };

  const submitRename = async (id: string) => {
    const title = draft.trim();
    setRenamingId(null);
    if (!title) return;
    const res = await fetch('/api/sessions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, title }),
    });
    if (res.ok) onRenamed(id, title);
  };

  const remove = async (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm('Delete this chat? This cannot be undone.')) return;
    const res = await fetch(`/api/sessions?id=${id}`, { method: 'DELETE' });
    if (res.ok) onDeleted(id);
  };

  return (
    <div className="flex-1 overflow-y-auto py-1">
      {list.map((chat) => {
        const active = chat.id === currentId;
        const empty = !chat.title && !chats.some((c) => c.id === chat.id);
        if (renamingId === chat.id) {
          return (
            <div key={chat.id} className="px-2 py-1.5">
              <input
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => submitRename(chat.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitRename(chat.id);
                  if (e.key === 'Escape') setRenamingId(null);
                }}
                maxLength={120}
                aria-label="Chat title"
                className="w-full rounded-md border bg-background px-2 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
            </div>
          );
        }
        return (
          <Link
            key={chat.id}
            href={`/workflows/${workflowId}/${chat.id}?view=chat`}
            className={cn(
              'group relative flex flex-col px-3 py-2 text-xs transition-colors hover:bg-muted',
              active && 'bg-muted font-medium',
            )}
          >
            <span className={cn('truncate pr-12', empty && 'text-muted-foreground')}>{chat.title ?? (empty ? 'New chat' : 'Untitled chat')}</span>
            <span className="text-[10px] font-normal text-muted-foreground">{formatDate(chat.updatedAt)}</span>
            {!empty && (
              <span className="absolute right-2 top-1/2 flex -translate-y-1/2 gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
                <button onClick={(e) => startRename(e, chat)} className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground" title="Rename" aria-label="Rename chat">
                  <Pencil className="h-3 w-3" />
                </button>
                <button onClick={(e) => remove(e, chat.id)} className="rounded p-1 text-muted-foreground hover:bg-background hover:text-destructive" title="Delete" aria-label="Delete chat">
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );
}
