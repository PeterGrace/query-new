/**
 * A readable chat title from the first message: first line, whitespace
 * collapsed, cut at a word boundary. Sessions created empty (a workflow's
 * "+ New Chat", or the one an app view needs) get theirs when the first
 * message arrives.
 */
export function deriveSessionTitle(message: string, max = 60): string | null {
  const line = message.split('\n').map((l) => l.trim()).find(Boolean);
  if (!line) return null;
  const text = line.replace(/\s+/g, ' ');
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:!?-]+$/, '') + '…';
}
