import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { colorOf } from './colors';
import type { PaperAwarenessUser } from './types';

/** Awareness client ids remembered, least recently used dropped first. */
const MAX_OWNERS = 20_000;

/**
 * Who first sent each paper's awareness client id: a state for an id someone
 * else claimed would move or (with a higher clock) hide their cursor. Per
 * process, which holds while the app runs as one replica.
 */
const owners = new Map<string, string>();

function claim(paperId: string, clientId: number, userId: string): boolean {
  const key = `${paperId}:${clientId}`;
  const owner = owners.get(key);
  if (owner !== undefined && owner !== userId) return false;
  // Re-inserted, so a tab that keeps sending stays clear of eviction.
  owners.delete(key);
  owners.set(key, userId);
  if (owners.size > MAX_OWNERS) owners.delete(owners.keys().next().value!);
  return true;
}

/**
 * A browser's awareness update with `user` in every state replaced by who
 * sent it: what the client wrote there (a colleague's email, the agent flag)
 * would otherwise be the name on its cursor for everyone. Cursors and
 * removals pass as they are. Null when the update doesn't decode, or isn't
 * one client's (a tab sends only its own) that this sender owns.
 */
export function withSender(update: Uint8Array, sender: { id: string; email: string }, paperId: string): Uint8Array | null {
  const awareness = new Awareness(new Y.Doc());
  try {
    applyAwarenessUpdate(awareness, update, 'relay');
    const user: PaperAwarenessUser = { id: sender.id, email: sender.email, name: sender.email.split('@')[0], color: colorOf(sender.id) };
    const clients = [...awareness.meta.keys()].filter((id) => id !== awareness.clientID);
    if (clients.length !== 1 || !claim(paperId, clients[0], sender.id)) return null;
    const states = new Map<number, Record<string, unknown>>();
    for (const id of clients) {
      const state = awareness.states.get(id);
      if (state) states.set(id, { ...state, user });
    }
    return encodeAwarenessUpdate(awareness, clients, states);
  } catch {
    return null;
  } finally {
    awareness.destroy();
  }
}
