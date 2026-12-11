'use client';

import Link from 'next/link';
import { FileText, Globe, Lock, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LabelChipList } from '@/components/labels/LabelChip';
import { formatDate } from '@/lib/format-date';
import { cn } from '@/lib/utils';
import type { PaperSummary } from '@/lib/paper/types';

function authorDisplay(email: string | null): string {
  if (!email) return 'Unknown';
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : email;
}

export function SharingBadge({ viewAccess, editAccess, className }: { viewAccess: PaperSummary['view_access']; editAccess: PaperSummary['edit_access']; className?: string }) {
  const Icon = viewAccess === 'public' ? Globe : viewAccess === 'org' || editAccess === 'org' ? Users : Lock;
  const label = viewAccess === 'public' ? 'Anyone with the link' : editAccess === 'org' ? 'Org can edit' : viewAccess === 'org' ? 'Org can view' : 'Private';
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs text-muted-foreground', className)} title={label}>
      <Icon className="h-3 w-3" aria-hidden />
      {label}
    </span>
  );
}

export function PaperCard({ paper, onDelete }: { paper: PaperSummary; onDelete?: (id: string) => void }) {
  return (
    <Link
      href={`/paper/${paper.id}`}
      className="group relative flex flex-col rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {/* Every block keeps its height whatever it holds (two lines of title,
          two of excerpt, one of details), so the cards in a row line up. */}
      <div className="flex items-start gap-3">
        <h3 className="line-clamp-2 min-h-12 min-w-0 flex-1 leading-6 font-medium">{paper.title}</h3>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-lg" aria-hidden>
          {paper.icon ?? <FileText className="h-4 w-4 text-muted-foreground" />}
        </span>
      </div>
      <p className="mt-1.5 line-clamp-2 min-h-10 flex-1 text-sm text-muted-foreground">{paper.excerpt || 'Empty paper'}</p>
      {/* One line: who can see it always shows; the details and labels share
          the rest. Short of room a label wraps onto a second line the box
          clips, so it drops out whole, and the details truncate last. */}
      <div className="mt-3 flex h-5 items-center gap-2">
        <div className="flex h-5 min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-2 overflow-hidden">
          <p className="mr-1 min-w-0 truncate text-xs leading-5 text-muted-foreground">
            {paper.is_owner ? 'You' : authorDisplay(paper.owner.email)} · edited {formatDate(paper.updated_at)}
          </p>
          <LabelChipList labels={paper.labels} max={2} className="contents" />
        </div>
        {paper.is_owner && onDelete && (
          // Below md, always shown in this row so it doesn't hide the icon on
          // touch; from md up, over the icon, which it stands in for on hover.
          // -my-2 lets the 36px target overhang the 20px row into the padding.
          <div className="-my-2 shrink-0 md:absolute md:top-4 md:right-4 md:my-0 md:opacity-0 md:transition-opacity md:group-hover:opacity-100 md:focus-within:opacity-100">
            <Button
              variant="secondary"
              size="icon"
              className="h-9 w-9 rounded-lg bg-transparent text-muted-foreground md:bg-secondary md:text-secondary-foreground"
              title="Delete"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (confirm(`Delete "${paper.title}"? Its comments and history go with it.`)) onDelete(paper.id);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
        <SharingBadge viewAccess={paper.view_access} editAccess={paper.edit_access} className="shrink-0 whitespace-nowrap" />
      </div>
    </Link>
  );
}
