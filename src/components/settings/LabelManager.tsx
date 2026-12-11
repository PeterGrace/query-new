'use client';

import { useMemo, useState } from 'react';
import { Pencil, Tag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import { LabelSummary } from '@/types';
import { useLabelCatalog } from '@/hooks/useLabelCatalog';
import { LabelEditDialog } from '@/components/labels/LabelEditDialog';
import { LabelChip } from '@/components/labels/LabelChip';
import { MAX_LABEL_NAME_LENGTH } from '@/lib/labels/limits';
import { labelUsageSummary } from '@/lib/labels/usage';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SettingsSection } from './SettingsSection';
import { toast } from 'sonner';

// Label | Used in | Owner | Edit from @md; narrower, the label's details stack
// in one column with Edit beside them.
const LABEL_ROW_GRID =
  'grid grid-cols-[minmax(0,1fr)_2.25rem] items-center gap-x-4 px-3 @md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.8fr)_minmax(0,1.4fr)_2.25rem]';

/**
 * Full label management: browse every label in the workspace, create new ones,
 * and edit or delete the ones you own (admins can edit any).
 */
export function LabelManager() {
  const { labels, loading, refresh } = useLabelCatalog();
  const [query, setQuery] = useState('');
  const [newName, setNewName] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<LabelSummary | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return labels;
    return labels.filter(
      (l) => l.name.toLowerCase().includes(q) || (l.description ?? '').toLowerCase().includes(q),
    );
  }, [labels, query]);

  const onCreateOpenChange = (open: boolean) => {
    // Stays open while a create is in flight: its completion closes the dialog
    // and opens the edit dialog, which would hit a reopened one instead.
    if (!open && creating) return;
    setCreateOpen(open);
    if (!open) setNewName('');
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;

    setCreating(true);
    try {
      const res = await fetch('/api/labels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not create label');
      toast.success(data.created ? `Created "${data.label.name}"` : `"${data.label.name}" already exists`);
      setCreateOpen(false);
      setNewName('');
      refresh();
      // Drop straight into the dialog so a description can be added right away.
      if (data.created) setEditing(data.label as LabelSummary);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create label');
    } finally {
      setCreating(false);
    }
  };

  return (
    <SettingsSection
      title="Labels"
      description="Shared tags for conversations, dashboards and papers. Anyone can create a label and apply it anywhere; only its owner or an admin can rename or delete it."
      action={
        <Button variant="outline" onClick={() => setCreateOpen(true)}>
          Create
        </Button>
      }
    >
      <div className="@container space-y-4">
        <SearchInput
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search labels..."
          className="w-full"
        />

        {loading ? (
          <p className="text-sm text-muted-foreground">Loading...</p>
        ) : filtered.length === 0 ? (
          <div className="text-center py-10 space-y-2">
            <Tag className="h-8 w-8 mx-auto text-muted-foreground/40" />
            <p className="text-sm text-muted-foreground">
              {query.trim() ? 'No labels match your search.' : 'No labels yet — create the first one.'}
            </p>
          </div>
        ) : (
          <div role="table" aria-label="Labels" className="divide-y overflow-hidden rounded-field border">
            {/* Below @md the columns stack under each label, so the header is for screen readers only. */}
            <div
              role="row"
              className={cn(LABEL_ROW_GRID, 'sr-only bg-muted py-2 text-xs font-medium text-muted-foreground @md:not-sr-only @md:grid @md:px-3 @md:py-2')}
            >
              <span role="columnheader">Label</span>
              <span role="columnheader">Used in</span>
              <span role="columnheader">Owner</span>
              <span role="columnheader" className="sr-only">
                Edit
              </span>
            </div>
            {filtered.map((label) => (
              <div key={label.id} role="row" className={cn(LABEL_ROW_GRID, 'gap-y-0.5 py-2.5')}>
                <div role="cell" className="min-w-0">
                  <LabelChip label={label} size="md" />
                  {label.description && (
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{label.description}</p>
                  )}
                </div>
                <span role="cell" className="truncate text-[13px] text-muted-foreground">
                  {labelUsageSummary(label)}
                </span>
                <span role="cell" className="truncate text-[13px] text-muted-foreground">
                  {label.owner.email ?? 'unknown'}
                </span>
                <div role="cell" className="col-start-2 row-span-3 row-start-1 @md:col-start-4 @md:row-span-1">
                  {label.can_manage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => setEditing(label)}
                      title="Edit label"
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Dialog open={createOpen} onOpenChange={onCreateOpenChange}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleCreate} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>New label</DialogTitle>
              <DialogDescription>Give the label a short name. Anyone in the organization can apply it.</DialogDescription>
            </DialogHeader>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Label name"
              aria-label="Label name"
              maxLength={MAX_LABEL_NAME_LENGTH}
              autoComplete="off"
              autoFocus
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onCreateOpenChange(false)} disabled={creating}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating || !newName.trim()}>
                {creating ? 'Creating...' : 'Create label'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <LabelEditDialog
        label={editing}
        open={!!editing}
        onOpenChange={(next) => !next && setEditing(null)}
        onSaved={() => refresh()}
      />
    </SettingsSection>
  );
}
