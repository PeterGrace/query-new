import type { ChatMessage } from '@/types';
import { stripAskUserCopy } from '@/lib/ask-user';
import { ALERT_QUESTION_ID } from '@/lib/agent/alert-offer';

/**
 * What a message's text is once shown: the one place that decides it, so the
 * message (MessageBubble) and the conversation's contents, which list its
 * sections and jump to them by position, always agree.
 */
type ShownMessage = Pick<ChatMessage, 'role' | 'content' | 'displayText' | 'isStreaming' | 'pendingQuestions'>;

// Remove duplicated content from text - checks for repeated blocks
export function deduplicateContent(text: string): string {
  if (!text || text.length < 50) return text;

  const trimmed = text.trim();

  // Check if the first line/sentence appears again later
  const firstLine = trimmed.split('\n')[0].trim();
  if (firstLine.length > 15) {
    const secondOccurrence = trimmed.indexOf(firstLine, firstLine.length);
    if (secondOccurrence > 0) {
      return trimmed.slice(0, secondOccurrence).trim();
    }
  }

  // Check for repeated paragraph blocks
  const paragraphs = trimmed.split(/\n\s*\n/).filter(p => p.trim());
  if (paragraphs.length >= 2) {
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const p of paragraphs) {
      const normalized = p.trim().replace(/\s+/g, ' ');
      if (!seen.has(normalized)) {
        seen.add(normalized);
        unique.push(p);
      }
    }
    if (unique.length < paragraphs.length) {
      return unique.join('\n\n').trim();
    }
  }

  return text;
}

const SQL_BLOCK = /<details>\s*<summary>View SQL Query<\/summary>\s*([\s\S]*?)\s*<\/details>/gi;

/** Each "View SQL Query" block's SQL, without its code fence. */
export function extractSQLBlocks(content: string): string[] {
  return [...content.matchAll(SQL_BLOCK)]
    .map((match) => match[1].replace(/^```sql\s*/i, '').replace(/```\s*$/, '').trim())
    .filter(Boolean);
}

/** Every statement the answer ran, one per CSV download. */
export function extractSQLQueries(content: string): string[] {
  return extractSQLBlocks(content).flatMap((block) =>
    block.split(';').map((part) => part.trim()).filter(Boolean),
  );
}

// A reply that stopped to ask carries a plain-text copy of its questions for
// the model's history; the question card shows them instead.
const hasQuestionCard = (message: ShownMessage) => message.role !== 'user' && Boolean(message.pendingQuestions);
// An alert offer is shown as saved: the server checks the alert's SQL against
// this message's last sql block, so dedupe must not drop part of it here.
const isAlertOffer = (message: ShownMessage) =>
  hasQuestionCard(message) && Boolean(message.pendingQuestions?.questions.some((q) => q.id === ALERT_QUESTION_ID));

/** The message's text as shown, and as Copy copies it: a finished answer's repeats dropped. */
export function shownText(message: ShownMessage): string {
  const content = hasQuestionCard(message) ? stripAskUserCopy(message.content) : message.content;
  if (message.role === 'user') return message.displayText ?? content;
  if (message.isStreaming || isAlertOffer(message)) return content;
  return deduplicateContent(content);
}

/**
 * What the message's markdown draws. With its SQL shown as pills (a finished
 * answer in a session), the SQL blocks are left to the pills: stripped before
 * the dedupe, which would drop a second block's identical opening tags and
 * leave its code in the text.
 */
export function shownMarkdown(message: ShownMessage, { sqlAsPills }: { sqlAsPills: boolean }): string {
  const pills = sqlAsPills && message.role !== 'user' && !message.isStreaming && extractSQLBlocks(message.content).length > 0;
  if (!pills) return shownText(message);
  const content = (hasQuestionCard(message) ? stripAskUserCopy(message.content) : message.content).replace(SQL_BLOCK, '');
  return (isAlertOffer(message) ? content : deduplicateContent(content)).trim();
}
