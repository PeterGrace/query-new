// Undoes a model repeating its own text in one reply (a stream glitch): cuts
// the reply at the point it starts over. Moved out of run.ts, unchanged, so it
// can be tested on Node.

export function deduplicateText(text: string): string {
  if (text.length < 100) return text;
  const trimmed = text.trim();
  const firstLine = trimmed.split('\n')[0].trim();
  if (firstLine.length > 20) {
    const secondOccurrence = trimmed.indexOf(firstLine, firstLine.length);
    if (secondOccurrence > 0) return trimmed.slice(0, secondOccurrence).trim();
  }
  for (let phraseLen = 100; phraseLen >= 50; phraseLen -= 10) {
    const firstPhrase = trimmed.slice(0, phraseLen);
    const secondPos = trimmed.indexOf(firstPhrase, phraseLen);
    if (secondPos > 0) return trimmed.slice(0, secondPos).trim();
  }
  const lines = trimmed.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  if (lines.length >= 4) {
    const normalize = (s: string) => s.replace(/[\u{1F1E0}-\u{1F1FF}\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}]/gu, '').toLowerCase().trim();
    const firstLineNorm = normalize(lines[0]);
    for (let i = 2; i < lines.length; i++) {
      if (normalize(lines[i]) === firstLineNorm) {
        let matchCount = 1;
        for (let j = 1; j < Math.min(5, lines.length - i); j++) {
          if (i + j < lines.length && normalize(lines[j]) === normalize(lines[i + j])) matchCount++;
        }
        if (matchCount >= 2) return lines.slice(0, i).join('\n');
      }
    }
  }
  return text;
}

/**
 * deduplicateText for the words saved before an ask_user card, except when they
 * hold a fenced code block: its cuts can drop the block, and its line rule
 * re-joins trimmed, non-blank lines, which re-indents SQL. An alert offer's
 * last ```sql block must be saved as shown, since create_scheduled_query
 * compares the alert's SQL against it.
 */
export function deduplicateAskIntro(intro: string): string {
  return intro.includes('```') ? intro : deduplicateText(intro);
}
