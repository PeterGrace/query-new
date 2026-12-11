import type { PromptPart, SessionTurn } from 'zidane';
import type { ImageAttachment, FileAttachment } from '@/types';

export const MAX_MSG_CHARS = 50_000;

/**
 * The current user message. Session memory goes here, ahead of the question,
 * rather than at the head of the history: it's picked per question, so it
 * changes every run, and anything that changes in front of the history stops
 * the history from being read from the prompt cache. The same goes for
 * `contextUpdate`: system-prompt sections that changed since the session's
 * prompt was frozen (see prompt-freeze.ts).
 */
export function buildPromptParts(
  message: string,
  images: ImageAttachment[] | undefined,
  files: FileAttachment[] | undefined,
  senderName?: string,
  memoryContext = '',
  contextUpdate = '',
): string | PromptPart[] {
  const question = senderName ? `[${senderName}]: ${message}` : message;
  const preamble = [
    contextUpdate && `<context_update>\n${contextUpdate}\n</context_update>`,
    memoryContext && `<session_memory>\n${memoryContext}\n</session_memory>`,
  ].filter(Boolean).join('\n\n');
  const text = preamble ? `${preamble}\n\n${question}` : question;
  const hasAttachments = (images && images.length > 0) || (files && files.length > 0);
  if (!hasAttachments) return text;

  const parts: PromptPart[] = [];
  if (images) {
    for (const img of images) {
      parts.push({
        type: 'image',
        mediaType: img.mediaType,
        data: img.base64,
        name: img.name,
      });
    }
  }
  if (files) {
    for (const f of files) {
      parts.push({
        type: 'document',
        mediaType: f.mediaType,
        data: f.content,
        encoding: f.encoding === 'base64' ? 'base64' : 'text',
        name: f.name,
      });
    }
  }
  parts.push({ type: 'text', text });
  return parts;
}

interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

const HISTORY_MIN_MESSAGES = 16;
const HISTORY_DROP_STEP = 8;

/**
 * Index of the first history message to replay. The window keeps 16–24
 * messages and drops the oldest 8 at a time, so its first message stays the
 * same for 8 messages in a row; a window sliding by one message per turn
 * would change the start of the conversation, and its cached copy, on every
 * turn.
 */
export function historyWindowStart(length: number): number {
  if (length <= HISTORY_MIN_MESSAGES + HISTORY_DROP_STEP) return 0;
  return Math.floor((length - HISTORY_MIN_MESSAGES) / HISTORY_DROP_STEP) * HISTORY_DROP_STEP;
}

/** `whole`: every message, for a run whose history is its source material (a paper draft), not a chat to keep cached. */
export function buildHistoryTurns(history: HistoryMessage[], { whole = false }: { whole?: boolean } = {}): SessionTurn[] {
  const now = Date.now();
  return history.slice(whole ? 0 : historyWindowStart(history.length)).map((m) => ({
    id: crypto.randomUUID(),
    role: m.role,
    content: [{
      type: 'text',
      text: m.content.length > MAX_MSG_CHARS
        ? m.content.slice(0, MAX_MSG_CHARS) + '\n[TRUNCATED: message too large]'
        : m.content,
    }],
    createdAt: now,
  }));
}
