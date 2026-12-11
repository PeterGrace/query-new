/** Slack rejects a section block whose text is longer than this. */
export const SECTION_TEXT_MAX = 3000;

/** The longest entity escapeMrkdwn writes, &amp;. */
const LONGEST_ENTITY = 5;

/** Slack's three control characters in mrkdwn text; anything else, like <!channel>, is then inert. */
export function escapeMrkdwn(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * escapeMrkdwn, cut into pieces of at most maxLength characters (at least 5,
 * so the longest entity fits). Escaping can make text up to five times longer,
 * past a block's length limit. Cuts go after the last newline, else the last
 * space, so no line or word is cut mid-way unless it is longer than a piece;
 * only then is the cut between input characters (never inside an entity like
 * &lt;). Each piece renders on its own, so a ``` fence or *bold* span that
 * crosses a cut still renders broken.
 */
export function escapeMrkdwnInChunks(text: string, maxLength: number): string[] {
  if (maxLength < LONGEST_ENTITY) throw new RangeError(`maxLength must be at least ${LONGEST_ENTITY}, got ${maxLength}`);
  const chunks: string[] = [];
  let chunk = '';
  for (const char of text) {
    const escaped = escapeMrkdwn(char);
    while (chunk && chunk.length + escaped.length > maxLength) {
      const cut = cutPoint(chunk);
      chunks.push(chunk.slice(0, cut));
      chunk = chunk.slice(cut);
    }
    chunk += escaped;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

/** Where to end a piece: after its last newline, else its last space, else at its end. */
function cutPoint(chunk: string): number {
  for (const separator of ['\n', ' ']) {
    const cut = chunk.lastIndexOf(separator) + 1;
    // A whitespace-only piece would post as an empty-looking section.
    if (cut > 0 && chunk.slice(0, cut).trim()) return cut;
  }
  return chunk.length;
}
