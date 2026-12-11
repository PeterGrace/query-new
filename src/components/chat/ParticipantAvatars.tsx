'use client';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ORG_MEMBER_ID } from '@/lib/access/org-edit';
import { useBranding } from '@/hooks/useBranding';
import { capitalize, orgAudience } from '@/lib/org-config/branding';
import { cn } from '@/lib/utils';
import type { SessionMember } from '@/types';
import { ParticipantList } from './ParticipantList';

/**
 * Who is in the conversation, as round avatars: one shows its initials, two
 * overlap, and more show the first two and "+N". They open the full list.
 */
export function ParticipantAvatars({
  sessionId,
  members,
  isOwner,
  onMembersChange,
}: {
  sessionId: string;
  members: SessionMember[];
  isOwner: boolean;
  onMembersChange?: (members: SessionMember[]) => void;
}) {
  const branding = useBranding();
  if (members.length === 0) return null;
  const shown = members.slice(0, 2);
  const rest = members.length - shown.length;
  const nameOf = (m: SessionMember) =>
    m.user_id === ORG_MEMBER_ID ? `${capitalize(orgAudience(branding))} (${m.role})` : `${m.email} (${m.role})`;
  const avatar = 'flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary-text ring-2 ring-background';

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${members.length} ${members.length === 1 ? 'participant' : 'participants'}`}
          title={members.map(nameOf).join('\n')}
          className="flex shrink-0 items-center -space-x-1.5 rounded-full outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
        >
          {shown.map((m) => (
            <span key={m.user_id} className={avatar}>
              {m.user_id === ORG_MEMBER_ID ? '*' : m.email.slice(0, 2).toUpperCase()}
            </span>
          ))}
          {rest > 0 && <span className={cn(avatar, 'bg-muted text-muted-foreground')}>+{rest}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        <ParticipantList sessionId={sessionId} members={members} isOwner={isOwner} onMembersChange={onMembersChange} />
      </PopoverContent>
    </Popover>
  );
}
