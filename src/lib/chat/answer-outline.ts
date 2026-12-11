import type { ChatMessage } from '@/types';
import { answerTitleNode, hastText, renderMessageHast, type HastNode } from '@/lib/markdown/message-markdown';
import { shownMarkdown } from './answer-text';

/** What an answer's contents entry needs: its title, and its sections' titles. */
export interface AnswerOutline {
  /** The text of the `h1` the answer opens with (MessageBubble draws it as the title). */
  title: string | null;
  /** The text of every `h2` the answer draws, in order: the targets the jumps count. */
  sections: string[];
}

/**
 * An answer's title and sections, read from the tree the chat renders it to
 * (renderMessageHast: the same parser and plugins as MessageBubble's markdown),
 * so every heading form, code fence and raw-HTML heading counts as it draws.
 */
export function answerOutline(markdown: string): AnswerOutline {
  const root = renderMessageHast(markdown);
  const sections: string[] = [];
  const visit = (node: HastNode) => {
    if (node.type === 'element' && node.tagName === 'h2') sections.push(hastText(node).trim());
    else node.children?.forEach(visit);
  };
  visit(root);
  const title = answerTitleNode(root);
  return { title: title ? hastText(title).trim() : null, sections };
}

// Contents are rebuilt on every streamed chunk, reading every answer. useChat
// keeps an unchanged message's object, so keyed by it, finished answers parse
// once however long the chat is (a capped cache of texts thrashes past its
// cap), and the streaming answer's earlier versions go with their objects.
const outlines = new WeakMap<object, { markdown: string; outline: AnswerOutline }>();

function messageOutline(message: object, markdown: string): AnswerOutline {
  const known = outlines.get(message);
  if (known?.markdown === markdown) return known.outline;
  const outline = answerOutline(markdown);
  outlines.set(message, { markdown, outline });
  return outline;
}

/** A question's first line as it reads: links, emphasis and code marks dropped. */
function plain(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|`)(.+?)\1/g, '$2')
    .trim();
}

/** One answer in the conversation's contents: a chapter, with its sections. */
export interface ContentsEntry {
  /** The answer's place in the chat (1, 2, 3…), as MessageList numbers it. */
  number: number;
  /** The answer's `# ` title, or else the question that prompted it. */
  label: string;
  /** Its `## ` section titles, as they read rendered. */
  sections: string[];
}

/**
 * The conversation's table of contents, from its messages: each answer under
 * its title, or the question it answers when it has none (a short reply, an
 * answer from before titles), with its sections. A note added while a run was
 * going is not a question, so the label skips it, unless it was requeued as a
 * run of its own (as useChat counts it).
 *
 * Read from the text each answer shows (`shownMarkdown`, with the same
 * `sqlAsPills` as its MessageBubble), so the sections listed are the ones
 * drawn, in the order the jumps count them.
 */
export function conversationContents(
  messages: Pick<ChatMessage, 'role' | 'content' | 'steerStatus' | 'isStreaming' | 'pendingQuestions'>[],
  { sqlAsPills }: { sqlAsPills: boolean },
): ContentsEntry[] {
  const entries: ContentsEntry[] = [];
  let question = '';
  for (const message of messages) {
    if (message.role === 'user') {
      if (!message.steerStatus || message.steerStatus === 'requeued') question = message.content.trim().split('\n', 1)[0] ?? '';
      continue;
    }
    if (message.role !== 'assistant') continue;
    const markdown = shownMarkdown(message, { sqlAsPills });
    const { title, sections } = messageOutline(message, markdown);
    const number = entries.length + 1;
    entries.push({ number, label: title || plain(question) || `Answer ${number}`, sections });
  }
  return entries;
}
