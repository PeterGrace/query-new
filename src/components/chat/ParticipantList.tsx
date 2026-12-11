'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { NativeSelect } from '@/components/ui/native-select';
import { SessionMember } from '@/types';
import { useAuth } from '@/hooks/useAuth';
import { useBranding } from '@/hooks/useBranding';
import { capitalize, orgAudience } from '@/lib/org-config/branding';
import { ORG_MEMBER_ID } from '@/lib/access/org-edit';
import { toast } from 'sonner';

interface ParticipantListProps {
  sessionId: string;
  members: SessionMember[];
  isOwner: boolean;
  onMembersChange?: (members: SessionMember[]) => void;
  className?: string;
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
};

export function ParticipantList({
  sessionId,
  members,
  isOwner,
  onMembersChange,
  className,
}: ParticipantListProps) {
  const { user } = useAuth();
  const branding = useBranding();
  const [pendingRole, setPendingRole] = useState<string | null>(null);

  async function changeRole(userId: string, newRole: string) {
    setPendingRole(userId);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/members`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, role: newRole }),
      });
      if (res.ok && onMembersChange) {
        const updated = members.map((m) =>
          m.user_id === userId ? { ...m, role: newRole as SessionMember['role'] } : m,
        );
        onMembersChange(updated);
      }
    } finally {
      setPendingRole(null);
    }
  }

  async function removeMember(userId: string) {
    try {
      const query = userId === ORG_MEMBER_ID ? 'everyone=1' : `userId=${userId}`;
      const res = await fetch(`/api/sessions/${sessionId}/members?${query}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? 'Could not remove participant');
        return;
      }
      if (onMembersChange) {
        onMembersChange(members.filter((m) => m.user_id !== userId));
      }
    } catch {
      // Best effort
    }
  }

  if (members.length === 0) return null;

  return (
    <div className={cn('space-y-1', className)}>
      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider px-1 mb-2">
        Participants
      </p>
      {members.map((member) => {
        const isMe = member.user_id === user?.id;
        const isOrg = member.user_id === ORG_MEMBER_ID;
        const displayName = isOrg ? capitalize(orgAudience(branding)) : member.email.split('@')[0];
        const initials = isOrg ? '*' : member.email.slice(0, 2).toUpperCase();

        return (
          <div key={member.user_id} className="flex items-center gap-2 px-1 py-1 rounded-field group">
            {/* Avatar */}
            <div className="h-6 w-6 rounded-full bg-muted flex items-center justify-center text-[10px] font-medium text-muted-foreground shrink-0">
              {initials}
            </div>

            {/* Name + role */}
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-foreground truncate">
                {displayName}
                {isMe && <span className="text-placeholder font-normal"> (you)</span>}
              </p>
            </div>

            {/* Role badge / selector */}
            {isOwner && !isMe && !isOrg && member.role !== 'owner' ? (
              <NativeSelect
                value={member.role}
                disabled={pendingRole === member.user_id}
                onChange={(e) => changeRole(member.user_id, e.target.value)}
                className="h-auto w-auto bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground shadow-none cursor-pointer md:text-[10px]"
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </NativeSelect>
            ) : (
              <span className={cn(
                'text-[10px] px-1.5 py-0.5 rounded-field font-medium',
                member.role === 'owner'
                  ? 'bg-primary text-primary-foreground'
                  : member.role === 'editor'
                    ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                    : 'bg-muted text-muted-foreground',
              )}>
                {ROLE_LABELS[member.role] ?? member.role}
              </span>
            )}

            {/* Remove button (owner can remove non-owners) */}
            {isOwner && !isMe && member.role !== 'owner' && (
              <button
                onClick={() => removeMember(member.user_id)}
                className="opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 p-2.5 -m-1 md:p-0 md:m-0 text-placeholder hover:text-destructive transition-all"
                title="Remove participant"
              >
                <XIcon className="h-3 w-3" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
