/**
 * Matching existing work against a prompt as it is typed. A prompt ("show me
 * revenue by region") rarely appears whole in a dashboard's title, but its key
 * words do, so it is matched word by word and ranked by how many hit.
 * Shared by GET /api/dashboards/public (?prompt=) and the home page's apps.
 */

const STOP_WORDS = new Set(
  (
    'a about across all also an and any are as at be been but by can could did do does each for from get give had has have ' +
    'how i if in into is it its just like many me more most much my need no not of on or our out over per please show so ' +
    'some tell than that the their them then there these they this those to up us vs want was we were what when where which ' +
    'who why will with would you your'
  ).split(' '),
);

/** Enough for any real prompt; a pasted paragraph stays a cheap query. */
const MAX_TERMS = 8;

/** The prompt's words worth matching: lowercased, de-duplicated, stop words and single characters dropped. */
export function promptTerms(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter((word) => word.length > 1 && !STOP_WORDS.has(word)))].slice(0, MAX_TERMS);
}

/** One point per term found in the description, two in the title; 0 is no match. */
export function scorePromptTerms(terms: string[], title: string, description?: string | null): number {
  const name = title.toLowerCase();
  const about = (description ?? '').toLowerCase();
  return terms.reduce((score, term) => score + (name.includes(term) ? 2 : about.includes(term) ? 1 : 0), 0);
}
