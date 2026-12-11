// Words never shown as ghost text. The model's vocabulary comes from prompts people
// typed into chatbots (see README.md), and a few explicit or offensive words made it in.
const BLOCKED_WORDS = new Set([
  'ass',
  'asshole',
  'bitch',
  'cock',
  'cunt',
  'dick',
  'erotic',
  'erotica',
  'faggot',
  'fetish',
  'fuck',
  'fucking',
  'motherfucker',
  'nigger',
  'nsfw',
  'nude',
  'porn',
  'pornhub',
  'pussy',
  'sexy',
  'shit',
  'slut',
  'whore',
  'wtf',
  'xxx',
]);

/**
 * `ghost` cut before its first blocked word, matched as a whole word,
 * case-insensitively and after NFKC normalization (as the tokenizer does), so
 * full-width letters don't get past it. The cut is at the word's index in the
 * original text: NFKC can change a word's length. A ghost that finishes the
 * word being typed is checked together with it, so "por" + "n" is dropped
 * while "cock" + "tail" is kept.
 */
export function withoutBlockedWords(input: string, ghost: string): string {
  const partial = input.match(/\p{L}+$/u)?.[0] ?? '';
  for (const word of (partial + ghost).matchAll(/\p{L}+/gu)) {
    const reachesGhost = word.index + word[0].length > partial.length;
    if (reachesGhost && BLOCKED_WORDS.has(word[0].normalize('NFKC').toLowerCase())) {
      return ghost.slice(0, Math.max(word.index - partial.length, 0)).trimEnd();
    }
  }
  return ghost;
}
