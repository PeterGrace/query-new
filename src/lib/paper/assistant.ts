// What the agent is called inside papers: "Ask query", "query suggestions",
// "@query" in a comment. Browser-safe. The agent itself is the app's usual
// one; this is only its name in the paper UI and in what it writes there.

export const ASSISTANT_NAME = 'query';

/** The author recorded on its suggestions (SuggestionAttr.author). */
export const ASSISTANT_AUTHOR = ASSISTANT_NAME;

/** Authors older papers carry for the same agent. */
const ASSISTANT_ALIASES = new Set([ASSISTANT_AUTHOR, 'zidane']);

export function isAssistantAuthor(author: string | null | undefined): boolean {
  return !!author && ASSISTANT_ALIASES.has(author);
}

/** "@query" in a comment asks the agent; "@zidane" from before the rename still works. Never an email ("@query@acme.com") or a domain ("@query.new"); a full stop after it is fine. */
export const ASSISTANT_MENTION_RE = /(^|[^\w.+-])@(query|zidane)\b(?![@\w]|\.\w)/i;

/** Splits text so the mention can be highlighted. */
export const ASSISTANT_MENTION_SPLIT_RE = /(@(?:query|zidane)\b(?![@\w]|\.\w))/i;
