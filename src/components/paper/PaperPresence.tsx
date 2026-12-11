'use client';

import { useEffect, useState } from 'react';
import type { Awareness } from 'y-protocols/awareness';
import { Sparkles } from 'lucide-react';
import { initialsOf } from '@/lib/paper/colors';
import { ASSISTANT_NAME } from '@/lib/paper/assistant';
import type { PaperAwarenessUser } from '@/lib/paper/types';

/** Everyone with the paper open, from Yjs awareness: one avatar per person, however many tabs. */
export function usePaperPeople(awareness: Awareness | null, selfId: string | null): PaperAwarenessUser[] {
  const [people, setPeople] = useState<PaperAwarenessUser[]>([]);
  useEffect(() => {
    if (!awareness) return;
    const read = () => {
      const byId = new Map<string, PaperAwarenessUser>();
      for (const [clientId, state] of awareness.getStates()) {
        const user = (state as { user?: PaperAwarenessUser }).user;
        if (!user?.id || clientId === awareness.clientID || user.id === selfId) continue;
        byId.set(user.agent ? `agent:${user.id}` : user.id, user);
      }
      setPeople([...byId.values()]);
    };
    read();
    awareness.on('change', read);
    return () => awareness.off('change', read);
  }, [awareness, selfId]);
  return people;
}

export function PaperPresence({ people }: { people: PaperAwarenessUser[] }) {
  if (people.length === 0) return null;
  const shown = people.slice(0, 5);
  return (
    <div className="flex items-center -space-x-1.5" aria-label={`${people.length} other${people.length === 1 ? '' : 's'} here`}>
      {shown.map((p) => (
        <span
          key={p.agent ? `agent:${p.id}` : p.id}
          title={p.agent ? `${ASSISTANT_NAME}${p.status ? `: ${p.status}` : ''}` : p.email}
          className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-background text-[10px] font-semibold text-white"
          style={{ backgroundColor: p.color }}
        >
          {p.agent ? <Sparkles className="h-3.5 w-3.5" /> : initialsOf(p.name || p.email)}
        </span>
      ))}
      {people.length > shown.length && (
        <span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-background bg-muted text-[10px] font-medium">+{people.length - shown.length}</span>
      )}
    </div>
  );
}
