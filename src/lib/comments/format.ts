import { escapeMrkdwn, escapeMrkdwnInChunks } from '@/lib/slack/mrkdwn';

const EXCERPT_CHARS = 200;

/** A comment on one line, cut to fit a notification's body. */
export function excerpt(content: string): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  return flat.length > EXCERPT_CHARS ? `${flat.slice(0, EXCERPT_CHARS - 1)}…` : flat;
}

/**
 * A comment as a Slack mrkdwn block quote, escaped, every line quoted, and at
 * most maxLength characters: a longer one is cut at a line or word and ends in
 * "…". Runs of blank lines are kept to one.
 */
export function quoteMrkdwn(content: string, maxLength: number): string {
  const text = content.trim().replace(/\n\s*\n/g, '\n\n');
  const quote = (escaped: string) => escaped.split('\n').map((line) => `>${line}`).join('\n');
  const whole = quote(escapeMrkdwn(text));
  if (whole.length <= maxLength) return whole;
  // Quoting adds a character a line, so the cut is retried shorter until it fits.
  for (let budget = maxLength - 1; budget >= 5; budget = Math.floor(budget * 0.9)) {
    const cut = quote(`${escapeMrkdwnInChunks(text, budget)[0].trimEnd()}…`);
    if (cut.length <= maxLength) return cut;
  }
  return '>…';
}
