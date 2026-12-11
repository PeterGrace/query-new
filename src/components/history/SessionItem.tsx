'use client';

import { Button } from '@/components/ui/button';
import { formatDate as formatShownDate } from '@/lib/format-date';

interface Session {
  id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
}

interface SessionItemProps {
  session: Session;
  onSelect: () => void;
  onDelete: () => void;
}

export function SessionItem({ session, onSelect, onDelete }: SessionItemProps) {
  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));

    if (days === 0) {
      return 'Today';
    } else if (days === 1) {
      return 'Yesterday';
    } else if (days < 7) {
      return `${days} days ago`;
    } else {
      return formatShownDate(date);
    }
  };

  return (
    <div
      className="group flex items-center gap-2 px-3 py-2 rounded-md hover:bg-muted cursor-pointer"
      onClick={onSelect}
    >
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">
          {session.title || 'Untitled conversation'}
        </p>
        <p className="text-xs text-muted-foreground">
          {formatDate(session.updated_at)}
        </p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
        onClick={(e) => {
          e.stopPropagation();
          if (confirm('Delete this conversation?')) {
            onDelete();
          }
        }}
      >
        <TrashIcon className="h-4 w-4" />
      </Button>
    </div>
  );
}

function TrashIcon({ className }: { className?: string }) {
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
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </svg>
  );
}
