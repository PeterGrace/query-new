'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Globe, Link2, Loader2, Lock, Share2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useBranding } from '@/hooks/useBranding';
import { capitalize, companyAudience } from '@/lib/org-config/branding';
import type { WorkflowVisibility } from '@/lib/workflow-app/visibility';

interface Member {
  userId: string;
  email: string | null;
  role: string;
}

/** What each visibility means, for the Share dialog and the app's settings. */
export function describeVisibility(visibility: WorkflowVisibility, audience: string): { label: string; detail: string } {
  switch (visibility) {
    case 'org':
      return { label: 'Listed in Explore', detail: `${capitalize(audience)} can find this app in Explore, view and use it.` };
    case 'link':
      return { label: 'Anyone with the link', detail: `${capitalize(audience)} with the link can view and use this app. Not listed in Explore.` };
    default:
      return { label: 'Private', detail: 'Only you and people you invite to edit can open this app.' };
  }
}

const VISIBILITY_OPTIONS: WorkflowVisibility[] = ['private', 'link', 'org'];

/**
 * Share an app: copy its link, set who besides its editors can open it
 * (visibility, see getWorkflowRole), and invite editors. Both are the
 * owner's; editors see the settings read-only.
 */
export function ShareAppButton({
  workflowId,
  name,
  size = 'sm',
  onVisibilityChange,
}: {
  workflowId: string;
  name: string;
  size?: 'sm' | 'xs';
  onVisibilityChange?: (visibility: WorkflowVisibility) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size={size} onClick={() => setOpen(true)}>
        <Share2 /> Share
      </Button>
      {open && (
        <ShareAppDialog
          workflowId={workflowId}
          name={name}
          onClose={() => setOpen(false)}
          onVisibilityChange={onVisibilityChange}
        />
      )}
    </>
  );
}

function ShareAppDialog({
  workflowId,
  name,
  onClose,
  onVisibilityChange,
}: {
  workflowId: string;
  name: string;
  onClose: () => void;
  onVisibilityChange?: (visibility: WorkflowVisibility) => void;
}) {
  const [members, setMembers] = useState<Member[]>([]);
  const [role, setRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [visibility, setVisibility] = useState<WorkflowVisibility>('private');
  const [savingVisibility, setSavingVisibility] = useState(false);

  const link = typeof window === 'undefined' ? '' : `${window.location.origin}/workflows/${workflowId}?view=app`;
  const isOwner = role === 'owner';

  // Bumped after an invite to re-read the member list.
  const [version, setVersion] = useState(0);
  const branding = useBranding();
  const audience = companyAudience(branding);
  const load = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/workflows/${workflowId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data) {
          setMembers(data.members ?? []);
          setRole(data.workflow?.role ?? null);
          if (data.workflow?.visibility) setVisibility(data.workflow.visibility);
        }
        setLoading(false);
      })
      .catch(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [workflowId, version]);

  const copy = async () => {
    await navigator.clipboard.writeText(link).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setInviting(true);
    setError(null);
    const res = await fetch(`/api/workflows/${workflowId}/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim() }),
    });
    setInviting(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? 'Could not invite');
      return;
    }
    toast.success(`${email.trim()} can now edit ${name}`);
    setEmail('');
    load();
  };

  const changeVisibility = async (next: WorkflowVisibility) => {
    setSavingVisibility(true);
    const res = await fetch(`/api/workflows/${workflowId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visibility: next }),
    }).catch(() => null);
    setSavingVisibility(false);
    if (!res?.ok) {
      toast.error('Could not change visibility');
      return;
    }
    setVisibility(next);
    onVisibilityChange?.(next);
    toast.success(`${name}: ${describeVisibility(next, audience).label}`);
  };

  const remove = async (userId: string) => {
    const res = await fetch(`/api/workflows/${workflowId}/members/${userId}`, { method: 'DELETE' });
    if (res.ok) setMembers((m) => m.filter((x) => x.userId !== userId));
  };

  const editors = members.filter((m) => m.role === 'owner' || m.role === 'editor');
  const current = describeVisibility(visibility, audience);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share {name}</DialogTitle>
          <DialogDescription>{current.detail} Only editors can change it.</DialogDescription>
        </DialogHeader>

        <div className="flex gap-2">
          <Input readOnly value={link} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <Button variant="outline" onClick={copy} className="shrink-0">
            {copied ? <Check /> : <Link2 />}
            {copied ? 'Copied' : 'Copy link'}
          </Button>
        </div>

        <div className="flex items-center gap-3 border-t pt-4">
          {visibility === 'org' ? (
            <Globe className="size-4 shrink-0 text-muted-foreground" />
          ) : visibility === 'link' ? (
            <Link2 className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <Lock className="size-4 shrink-0 text-muted-foreground" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{current.label}</p>
            <p className="text-xs text-muted-foreground">{current.detail}</p>
          </div>
          {isOwner && (
            <div className="flex shrink-0 items-center gap-2">
              {savingVisibility && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
              <select
                aria-label="Who can open this app"
                className="rounded-md border bg-background px-2 py-1 text-sm"
                value={visibility}
                disabled={loading || savingVisibility}
                onChange={(e) => void changeVisibility(e.target.value as WorkflowVisibility)}
              >
                {VISIBILITY_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {describeVisibility(v, audience).label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="space-y-3 border-t pt-4">
          <p className="text-sm font-medium">Can edit</p>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <ul className="space-y-2">
              {editors.map((m) => (
                <li key={m.userId} className="flex items-center gap-2 text-sm">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">
                    {(m.email ?? '?').slice(0, 2).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{m.email ?? 'Unknown'}</span>
                  <span className="text-xs text-muted-foreground">{m.role === 'owner' ? 'Owner' : 'Editor'}</span>
                  {isOwner && m.role !== 'owner' && (
                    <Button variant="ghost" size="icon-xs" onClick={() => remove(m.userId)} title="Remove editor">
                      <X />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {isOwner ? (
            <form onSubmit={invite} className="space-y-2">
              <div className="flex gap-2">
                <Input
                  type="email"
                  placeholder="teammate@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <Button type="submit" disabled={inviting || !email.trim()} className="shrink-0">
                  {inviting && <Loader2 className="animate-spin" />}
                  Invite to edit
                </Button>
              </div>
              {error && <p className="text-xs text-destructive">{error}</p>}
            </form>
          ) : (
            !loading && <p className="text-xs text-muted-foreground">Only the owner can add editors.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
