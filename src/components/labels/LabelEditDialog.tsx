'use client';

import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label as FieldLabel } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { LabelSummary } from '@/types';
import { toast } from 'sonner';
import { LabelColorPicker } from './LabelColorPicker';
import { LabelChip } from './LabelChip';
import { DEFAULT_LABEL_COLOR, LabelColor, toLabelColor } from '@/lib/labels/colors';
import { MAX_LABEL_NAME_LENGTH } from '@/lib/labels/limits';

interface LabelEditDialogProps {
  label: LabelSummary | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful save or delete so callers can refresh. */
  onSaved?: (label: LabelSummary | null) => void;
}

/**
 * Edit a label's name and description, or delete it. Only rendered for labels
 * the user can manage (`can_manage`), and the API enforces the same rule.
 */
export function LabelEditDialog({ label, open, onOpenChange, onSaved }: LabelEditDialogProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState<LabelColor>(DEFAULT_LABEL_COLOR);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (label && open) {
      setName(label.name);
      setDescription(label.description ?? '');
      setColor(toLabelColor(label.color));
    }
  }, [label, open]);

  if (!label) return null;

  const usageCount = label.session_count + label.dashboard_count + label.paper_count;

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error('Label name is required');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/labels/${label.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed, description, color }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not save label');
      toast.success('Label updated');
      onSaved?.(data.label as LabelSummary);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save label');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const warning = usageCount
      ? `Delete "${label.name}"? It will be removed from ${usageCount} item${usageCount === 1 ? '' : 's'}.`
      : `Delete "${label.name}"?`;
    if (!confirm(warning)) return;

    setDeleting(true);
    try {
      const res = await fetch(`/api/labels/${label.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not delete label');
      toast.success('Label deleted');
      onSaved?.(null);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete label');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit label</DialogTitle>
          <DialogDescription>
            Owned by {label.owner.email ?? 'unknown'}. Changes apply everywhere this label is used
            {usageCount > 0 ? ` (${usageCount} item${usageCount === 1 ? '' : 's'})` : ''}.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <FieldLabel htmlFor="label-name">Name</FieldLabel>
            <Input
              id="label-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={MAX_LABEL_NAME_LENGTH}
              placeholder="e.g. revenue"
            />
          </div>
          <div className="space-y-2">
            <FieldLabel htmlFor="label-description">Description</FieldLabel>
            <Textarea
              id="label-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="What this label is for"
            />
          </div>
          <div className="space-y-2">
            <FieldLabel>Color</FieldLabel>
            <LabelColorPicker value={color} onChange={setColor} />
            <div className="pt-1">
              <LabelChip
                label={{
                  id: label.id,
                  name: name.trim() || label.name,
                  description,
                  color,
                }}
                size="md"
              />
            </div>
          </div>
        </div>

        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" onClick={handleDelete} disabled={deleting || saving}>
            {deleting ? 'Deleting...' : 'Delete'}
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving || deleting}>
              {saving ? 'Saving...' : 'Save'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
