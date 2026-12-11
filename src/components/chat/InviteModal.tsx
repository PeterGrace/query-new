'use client';

import { useState } from 'react';
import { SessionMember } from '@/types';
import { ORG_MEMBER_ID } from '@/lib/access/org-edit';
import { useBranding } from '@/hooks/useBranding';
import { capitalize, orgAudience } from '@/lib/org-config/branding';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface InviteModalProps {
  sessionId: string;
  /** The session is already shared with everyone. */
  everyoneCanEdit: boolean;
  /** Offer sharing with everyone; off where another switch owns it (a paper's). */
  allowEveryone?: boolean;
  onClose: () => void;
  onInvited?: (member: SessionMember) => void;
}

export function InviteModal({ sessionId, everyoneCanEdit, allowEveryone = true, onClose, onInvited }: InviteModalProps) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const everyone = capitalize(orgAudience(useBranding()));
  // A typed wildcard (*@<org domain>) is still accepted and shares with
  // everyone, which grants edit only; the server rejects any other.
  const isWildcard = email.includes('*');

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) {
      setError('Email is required');
      return;
    }
    await invite({ email: email.trim(), role: isWildcard ? 'editor' : role });
  }

  async function invite(body: { email: string; role: 'editor' | 'viewer' } | { everyone: true }) {
    setError(null);
    setSuccess(null);
    setIsLoading(true);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'Failed to invite user');
        return;
      }

      if (data.orgCanEdit) {
        if ('email' in body) setEmail('');
        setSuccess(`${everyone} can now edit this chat`);
        onInvited?.({
          id: ORG_MEMBER_ID,
          session_id: sessionId,
          user_id: ORG_MEMBER_ID,
          email: '',
          role: 'editor',
          invited_at: new Date().toISOString(),
          accepted_at: null,
        });
        return;
      }
      if (!('email' in body)) return;

      const memberEmail = body.email;
      setEmail('');
      setSuccess(`${memberEmail} has been invited as ${role}`);

      if (onInvited && data.member) {
        onInvited({
          id: data.member.id,
          session_id: data.member.sessionId ?? sessionId,
          user_id: data.member.userId,
          email: memberEmail,
          role: data.member.role,
          invited_by: data.member.invitedBy,
          invited_at: data.member.invitedAt ?? new Date().toISOString(),
          accepted_at: data.member.acceptedAt ?? null,
        });
      }
    } catch {
      setError('Failed to invite user');
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="text-base">Invite to session</DialogTitle>
        </DialogHeader>

        {allowEveryone && (
        <div className="flex items-center gap-3 p-3 rounded-field border border-input">
          <div className="h-7 w-7 rounded-full bg-muted flex items-center justify-center text-xs font-medium text-muted-foreground shrink-0">
            *
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-foreground truncate">{everyone}</p>
            <p className="text-[11px] text-muted-foreground">
              {everyoneCanEdit
                ? 'Can edit. Remove them from the participants to undo.'
                : 'Can edit. Their questions run on the shared warehouse connection.'}
            </p>
          </div>
          {everyoneCanEdit ? (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">
              Can edit
            </span>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-xs"
              onClick={() => invite({ everyone: true })}
              disabled={isLoading}
            >
              Share
            </Button>
          )}
        </div>
        )}

        <form onSubmit={handleInvite} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1.5">
              Email address
            </label>
            <Input
              type="text"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="colleague@example.com"
              autoFocus
            />
          </div>

          {!isWildcard && (
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1.5">
              Role
            </label>
            <div className="flex gap-2">
              {(['editor', 'viewer'] as const).map((r) => (
                <Button
                  key={r}
                  type="button"
                  variant="outline"
                  onClick={() => setRole(r)}
                  className={cn(
                    'flex-1 h-auto flex-col gap-0 py-2 px-3 text-xs md:h-auto',
                    role === r
                      ? 'bg-muted border-input-focus text-foreground font-medium'
                      : 'text-muted-foreground',
                  )}
                >
                  <span className="font-medium capitalize">{r}</span>
                  <span className="block text-[10px] font-normal opacity-70 mt-0.5">
                    {r === 'editor' ? 'Can send messages' : 'Read only'}
                  </span>
                </Button>
              ))}
            </div>
          </div>
          )}

          {error && (
            <p className="text-xs text-destructive">{error}</p>
          )}
          {success && (
            <p className="text-xs text-green-600 dark:text-green-400">{success}</p>
          )}

          <div className="flex gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose} className="flex-1">
              Done
            </Button>
            <Button type="submit" disabled={isLoading || !email.trim()} className="flex-1">
              {isLoading ? 'Inviting...' : 'Invite'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
