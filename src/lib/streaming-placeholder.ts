import type { ChatMessage, PendingNote } from '@/types';
import { applyUserNote, USER_NOTE, type UserNoteEvent } from '@/lib/tool-activity';

function isStreamingReply(m: ChatMessage | undefined): m is ChatMessage {
  return m?.role === 'assistant' && m.isStreaming === true;
}

/**
 * Give a run's stream an empty assistant message to write into, unless the
 * thread already ends in one. Without it, stream chunks land on the last saved
 * reply. Idempotent, so every path that can see a run start (the per-run
 * stream, the session stream, a reconnect after reload) can call it. `id`:
 * the new reply's id, chosen by the caller so it can route events to it
 * before this update commits (useChat's streamingReplyIdRef).
 */
export function withStreamingPlaceholder(messages: ChatMessage[], id: string = crypto.randomUUID()): ChatMessage[] {
  if (isStreamingReply(messages[messages.length - 1])) return messages;
  return [
    ...messages,
    { id, role: 'assistant', content: '', timestamp: new Date(), isStreaming: true },
  ];
}

/**
 * Replace the thread with saved history, keeping a reply that is streaming
 * right now: the session stream can announce a run before the history fetch
 * returns. Only the assistant tail is kept. Its user message is already saved,
 * so it is in `history`. A reply `history` already holds (by id, or the
 * saved id its run's `done` noted) is not kept a second time.
 */
export function replaceWithHistory(current: ChatMessage[], history: ChatMessage[]): ChatMessage[] {
  const tail = current[current.length - 1];
  if (!isStreamingReply(tail)) return history;
  const saved = history.some((m) => m.id === tail.id || (tail.savedId !== undefined && m.id === tail.savedId));
  return saved ? history : [...history, tail];
}

/**
 * A reload's replacement for the thread: `history` (keeping a streaming reply,
 * with `keepStreamingReply`, as replaceWithHistory does), plus the messages of
 * a send made while the history was being fetched (`isNewSend`): its user
 * message and reply placeholder, which the history can't hold yet. A history
 * read after the send saved its message ends in that message, still
 * unanswered; the optimistic copy is then dropped.
 */
export function reloadKeepingNewSend(
  current: ChatMessage[],
  history: ChatMessage[],
  isNewSend: (m: ChatMessage) => boolean,
  keepStreamingReply = false,
): ChatMessage[] {
  const sent = current.filter(isNewSend);
  const rest = sent.length ? current.filter((m) => !isNewSend(m)) : current;
  const thread = keepStreamingReply ? replaceWithHistory(rest, history) : history;
  if (!sent.length) return thread;
  const last = history[history.length - 1];
  const saved = last?.role === 'user' ? last.content : undefined;
  return [...thread, ...sent.filter((m) => !(m.role === 'user' && m.content === saved))];
}

/** Apply `update` to the reply that's streaming, if there is one. */
function updateStreamingReply(
  messages: ChatMessage[],
  update: (reply: ChatMessage) => ChatMessage,
): ChatMessage[] {
  const idx = messages.findLastIndex(isStreamingReply);
  if (idx === -1) return messages;
  const updated = [...messages];
  updated[idx] = update(messages[idx]);
  return updated;
}

/**
 * Messages sent into a running reply render inside it rather than as turns of
 * their own: waiting under the activity line until the agent reads them, then
 * among its steps at the point it did (see src/lib/agent/run-steering.ts).
 */
export function addPendingNote(messages: ChatMessage[], note: PendingNote): ChatMessage[] {
  return updateStreamingReply(messages, (reply) => ({
    ...reply,
    pendingNotes: [...(reply.pendingNotes ?? []), note],
  }));
}

/** The server assigned the note's message id. */
export function renamePendingNote(messages: ChatMessage[], fromId: string, toId: string): ChatMessage[] {
  return updateStreamingReply(messages, (reply) => ({
    ...reply,
    pendingNotes: reply.pendingNotes?.map((n) => (n.id === fromId ? { ...n, id: toId } : n)),
  }));
}

export function removePendingNote(messages: ChatMessage[], id: string): ChatMessage[] {
  return updateStreamingReply(messages, (reply) => ({
    ...reply,
    pendingNotes: reply.pendingNotes?.filter((n) => n.id !== id),
  }));
}

/**
 * The agent read a note: record it among the reply's steps and stop showing it
 * as waiting. Matches the waiting copy by id, or by text when the read beat the
 * sender's POST response and the copy still has its client-side id.
 */
export function markNoteRead(messages: ChatMessage[], note: UserNoteEvent): ChatMessage[] {
  return updateStreamingReply(messages, (reply) => {
    const pending = reply.pendingNotes ?? [];
    const byId = pending.findIndex((n) => n.id === note.messageId);
    const idx = byId !== -1 ? byId : pending.findIndex((n) => n.content === note.content);
    return {
      ...reply,
      toolActivities: applyUserNote(reply.toolActivities ?? [], note),
      pendingNotes: idx === -1 ? pending : pending.filter((_, i) => i !== idx),
    };
  });
}

/**
 * Steer messages are also saved as ordinary user messages (so later runs see
 * them in history). Drop those from the list where a reply already shows them
 * as a note, so they don't appear twice. A steer no reply shows (the run was
 * stopped, or the reply was never saved) keeps its own bubble.
 */
export function withoutNotesShownInReplies(messages: ChatMessage[]): ChatMessage[] {
  const shown = new Set<string>();
  for (const m of messages) {
    if (m.role !== 'assistant') continue;
    for (const a of m.toolActivities ?? []) if (a.toolName === USER_NOTE) shown.add(a.id);
    for (const n of m.pendingNotes ?? []) shown.add(n.id);
  }
  if (shown.size === 0) return messages;
  return messages.filter((m) => !(m.role === 'user' && m.steerStatus && shown.has(m.id)));
}
