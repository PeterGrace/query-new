import { isMap, isScalar, isSeq, parse, parseDocument, type Scalar } from 'yaml';
import { storedStringWithout } from './url-credentials';

// Apart from url-credentials.ts, which schema.ts imports: that chain takes zod and .ts siblings only.

/** `value` written as `node` was (plain or single-quoted) where it reads back the same in block and flow context; JSON (a double-quoted scalar) otherwise. */
function yamlScalar(node: Scalar, value: string): string {
  if (node.type === 'PLAIN' && !/[\n,[\]{}#]|: /.test(value) && parse(value) === value) return value;
  if (node.type === 'QUOTE_SINGLE' && !value.includes('\n')) return `'${value.replaceAll("'", "''")}'`;
  return JSON.stringify(value);
}

// scheme://userinfo@: the userinfo runs to the last "@" before the host ends.
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#'"]*@/gi;
// host: userinfo@name (or account:), block or flow style, quoted or not.
const HOST_USERINFO = /(\b(?:host|account)["']?\s*:\s*["']?)[^\s'",}]*@/g;

/**
 * Stored org.yaml text with the credentials removed from its URLs and hosts,
 * for a route that sends it out (the editor, history diffs, exports). Saving
 * the text back drops them, as saving must.
 */
export function redactUrlCredentials(text: string): string {
  // Each parsed string the read would change, rewritten in place: the regexes alone miss a password with a
  // quote, comma or space, an escaped "@", a folded scalar and the forms only the URL parser takes (https:/u:p@h).
  const edits: { from: number; to: number; scalar: string }[] = [];
  const doc = parseDocument(text);
  const walk = (node: unknown, key: PropertyKey | undefined) => {
    if (isScalar(node)) {
      const without = typeof node.value === 'string' && node.range ? storedStringWithout(node.value, key) : undefined;
      if (without !== undefined) edits.push({ from: node.range![0], to: node.range![1], scalar: yamlScalar(node, without) });
    } else if (isMap(node)) {
      for (const pair of node.items) {
        walk(pair.key, undefined);
        walk(pair.value, isScalar(pair.key) ? (pair.key.value as PropertyKey) : undefined);
      }
    } else if (isSeq(node)) {
      node.items.forEach((item, i) => walk(item, i));
    }
  };
  if (doc.errors.length === 0) walk(doc.contents, undefined);
  const rewritten = edits
    .sort((a, b) => b.from - a.from)
    // A block scalar's range takes in the line break after it: kept.
    .reduce((out, { from, to, scalar }) => out.slice(0, from) + scalar + /\s*$/.exec(out.slice(from, to))![0] + out.slice(to), text);
  // Then comments, and text that doesn't parse.
  return rewritten.replace(URL_USERINFO, '$1').replace(HOST_USERINFO, '$1');
}
