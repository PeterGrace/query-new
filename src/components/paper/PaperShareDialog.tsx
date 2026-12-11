'use client';

import { useState } from 'react';
import { Copy, Globe, Lock, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { InviteModal } from '@/components/chat/InviteModal';
import { useBranding } from '@/hooks/useBranding';
import { capitalize, orgAudience } from '@/lib/org-config/branding';
import type { PaperDetail } from '@/lib/paper/types';
import { cn } from '@/lib/utils';

interface Props {
  paper: PaperDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: (paper: PaperDetail) => void;
}

const VIEW_OPTIONS = [
  { value: 'private', label: 'Only people invited', icon: Lock },
  { value: 'org', label: 'Everyone in the org can view', icon: Users },
  { value: 'public', label: 'Anyone with the link can view', icon: Globe },
] as const;

export function PaperShareDialog({ paper, open, onOpenChange, onChanged }: Props) {
  const [saving, setSaving] = useState(false);
  const [inviting, setInviting] = useState(false);
  const everyone = capitalize(orgAudience(useBranding()));

  const patch = async (body: Record<string, unknown>) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/papers/${paper.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      onChanged(data);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'Could not change sharing');
    } finally {
      setSaving(false);
    }
  };

  const link = typeof window === 'undefined' ? '' : `${window.location.origin}/paper/${paper.id}`;

  return (
    <>
      <Dialog open={open && !inviting} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Share “{paper.title}”</DialogTitle>
            <DialogDescription>People who can edit can also ask query to work on it.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              {VIEW_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  disabled={!paper.is_owner || saving}
                  onClick={() => patch({ view_access: o.value })}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-60',
                    paper.view_access === o.value ? 'border-primary bg-primary/5' : 'hover:bg-accent',
                  )}
                >
                  <o.icon className="h-4 w-4 text-muted-foreground" />
                  {o.label}
                </button>
              ))}
            </div>
            <label className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
              <span>{everyone} can edit</span>
              <Switch checked={paper.edit_access === 'org'} disabled={!paper.is_owner || saving} onCheckedChange={(v) => patch({ edit_access: v ? 'org' : 'private' })} />
            </label>
            {!paper.is_owner && <p className="text-xs text-muted-foreground">Only the owner changes who can see or edit this paper.</p>}
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => { void navigator.clipboard.writeText(link); toast.success('Link copied'); }}>
                <Copy className="h-4 w-4" /> Copy link
              </Button>
              {paper.is_owner && (
                <Button className="flex-1" onClick={() => setInviting(true)}>
                  <UserPlus className="h-4 w-4" /> Invite people
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
      {inviting && (
        <InviteModal
          sessionId={paper.session_id}
          everyoneCanEdit={paper.edit_access === 'org'}
          allowEveryone={false}
          onClose={() => setInviting(false)}
          onInvited={() => toast.success('Invited')}
        />
      )}
    </>
  );
}
