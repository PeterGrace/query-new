/**
 * Secret redaction for eval trajectories (trajectory.ts), which are written to
 * disk to be shared outside the team. A run's prompts, tool inputs and tool
 * results can quote credentials: a connection string from a dbt file, a key in
 * an error message. Everything that looks like one is replaced before the file
 * is written; a false positive only blanks a value in a shared file, a miss
 * leaks it, so the patterns err wide.
 */

export const REDACTED = '[redacted]';

/** Env vars whose values are credentials; their exact values are redacted wherever they appear. */
const SECRET_ENV_NAME = /API_?KEY|ACCESS_KEY|PRIVATE_KEY|_KEY$|SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|_PAT$/i;
/** Shorter values are too likely to be ordinary words to replace everywhere. */
const MIN_SECRET_LENGTH = 8;

/** Text shapes of credentials, each replaced in place. */
const PATTERNS: [RegExp, string][] = [
  // PEM private keys (Snowflake key-pair auth, GitHub App keys).
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, REDACTED],
  // Credentials in a URL's userinfo: postgres://user:pass@host, https://user:token@host.
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:'"]+:[^\s/@'"]+@/gi, `$1${REDACTED}@`],
  // Provider and service tokens with a recognisable prefix.
  [/\bsk-ant-[\w-]{16,}/g, REDACTED],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g, REDACTED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})/g, REDACTED],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\blin_(?:api|oauth)_[A-Za-z0-9]{32,}/g, REDACTED],
  // JWTs (OAuth access tokens, Snowflake OAuth, session tokens).
  [/\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g, REDACTED],
  // Authorization header values.
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]{16,}=*/g, `$1 ${REDACTED}`],
  // Cookie headers quoted in text: the whole value is session state. Quotes may be JSON-escaped (\"),
  // as in a tool result that is itself JSON text; the value stops at the closing quote.
  [/\b((?:set-)?cookie\\?["']?\s*:\s*\\?["']?)(?:[^\r\n"\\]|\\(?!"))+/gi, `$1${REDACTED}`],
  // key=value / key: value assignments of a credential (env files, connection params, JSON in text),
  // prefixed names included (SNOWFLAKE_PASSWORD=..., githubToken: ...), quotes plain or JSON-escaped.
  // A bare `token` with an unquoted number is a count (max_token: 128000); a quoted one is a value, as in redactSecrets.
  // An unquoted value ends at a run of closing } or ] followed by a delimiter or the end, as in compact JSON text,
  // so a } or ] inside it goes too, adjacent ones included (ab}}cd); a quoted one ends at its quote. The run also
  // ends it before a JSON escape (\n, \", as in JSON-stringified text) or a ) that is itself followed by ), \, a
  // delimiter or the end; any other \ or ) after it is part of the value (ab})cd, ab}\cd).
  // The run is consumed whole and the 6-character minimum, which counts each bracket, is checked by a lookahead over
  // at most 6 characters, so a long run costs linear time.
  // A value an earlier pattern already replaced is skipped (its ] would otherwise be left over).
  [
    /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]*?(?:api[_-]?key|access[_-]?key(?:[_-]?id)?|secret(?:[_-]?(?:access[_-]?)?key)?|client[_-]?secret|password|passwd|pwd|(?:auth|access|refresh|bearer)[_-]?token|token(?!\\?["']?\s*[:=]\s*\d+(?![^\s"'&,;\\}\]]))|x[_-]amz[_-]signature|private[_-]?key|cookie)\\?["']?\s*[:=]\s*\\?["']?)(?!\[redacted\])(?:(?<=["'])(?:[^\s"'&,;\\]|\\(?!["'])){6,}|(?<!["'])(?=(?:[^\s"'&,;\\}\]]|[}\]](?=[}\]]*(?![}\]\s"'&,;]|\)(?=[)\\\s"'&,;]|$)|\\[nrt"']|$))|\\(?!["'])){6})(?:[^\s"'&,;\\}\]]|[}\]]+(?![}\]\s"'&,;]|\)(?=[)\\\s"'&,;]|$)|\\[nrt"']|$)|\\(?!["']))+)/gi,
    `$1${REDACTED}`,
  ],
];

/**
 * Object keys whose values are credentials whatever they look like, matched on the end of the key in snake_case
 * (credentialKeyWords), with any prefix, as redactText matches names: `password`, `db_password`, `dbpassword`,
 * `snowflakePassword`, `authtoken`, `x-api-key`, `set-cookie`.
 */
const SECRET_KEY = /(?:api_?key|access_?key|secret_?key|private_?key|token|secret|password|passwd|passphrase|authorization|cookie)$/;

/** `key` in lower snake_case: camelCase words and `-` split on `_`. */
function credentialKeyWords(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/-/g, '_').toLowerCase();
}

/** `*token` keys whose numbers are credentials too, not counts: redactText's (auth|access|refresh|bearer)[_-]?token. */
const AUTH_TOKEN_KEY = /(?:auth|access|refresh|bearer)_?token$/;


/** The values of credential env vars present in `env`, longest first (so a key that contains another goes whole). */
export function secretsFromEnv(env: Record<string, string | undefined> = process.env): string[] {
  const values = Object.entries(env)
    .filter(([name, value]) => value && value.length >= MIN_SECRET_LENGTH && (SECRET_ENV_NAME.test(name) || hasUrlPassword(value)))
    .map(([, value]) => value as string);
  return [...new Set(values)].sort((a, b) => b.length - a.length);
}

function hasUrlPassword(value: string): boolean {
  if (!URL.canParse(value)) return false;
  return new URL(value).password !== '';
}

/** `text` with every known secret value and credential-shaped string replaced. */
export function redactText(text: string, secrets: readonly string[] = []): string {
  // A secret with " or \ also appears JSON-escaped, e.g. inside a tool result that is itself JSON text.
  const forms = secrets.flatMap((s) => [s, JSON.stringify(s).slice(1, -1)]);
  let out = forms.reduce((acc, s) => acc.split(s).join(REDACTED), text);
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

const JSON_SCHEMA_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
const JSON_SCHEMA_KEYWORDS = new Set([
  'type', 'description', 'title', 'properties', 'items', 'enum', 'const', 'format', 'default', 'examples', 'required',
  'additionalProperties', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
  'multipleOf', 'minItems', 'maxItems', 'uniqueItems', 'nullable', 'oneOf', 'anyOf', 'allOf', 'not', '$ref', '$schema',
  'deprecated', 'readOnly', 'writeOnly',
]);

/**
 * A JSON-schema property (a tool's schema property named `token`, say): only schema keywords, and a
 * JSON-Schema `type` name or a `properties` object. `{ type: 'bearer', value }` is a credential, not a schema.
 */
function isJsonSchema(v: object): boolean {
  const o = v as Record<string, unknown>;
  if (!Object.keys(o).every((k) => JSON_SCHEMA_KEYWORDS.has(k))) return false;
  const types = Array.isArray(o.type) ? o.type : [o.type];
  const typed = o.type !== undefined && types.every((t) => typeof t === 'string' && JSON_SCHEMA_TYPES.has(t));
  return typed || (o.properties != null && typeof o.properties === 'object' && !Array.isArray(o.properties));
}

/** Schema keywords that carry example or literal values, which in a credential's schema can be the credential itself. */
const SCHEMA_VALUE_KEYWORDS = new Set(['default', 'examples', 'const', 'enum']);

/** What the entry rules need to know of a value, whether a JS value or a value in JSON text (JsonNode). */
interface ValueShape {
  kind: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';
  isSchema: () => boolean;
}

function valueShape(v: unknown): ValueShape {
  const kind = v == null ? 'null'
    : Array.isArray(v) ? 'array'
      : typeof v === 'object' ? 'object'
        : typeof v === 'boolean' ? 'boolean'
          : typeof v === 'number' ? 'number' : 'string';
  return { kind, isSchema: () => kind === 'object' && isJsonSchema(v as object) };
}

/**
 * What redactSecrets does with entry `key` of an object: replace its value, or walk it with these flags.
 * Under a credential-named key (SECRET_KEY), anything but null, a boolean or a JSON schema (isJsonSchema) is the credential;
 * a number under another `*token` key is a count (maxToken: 409600), the same keys redactText keeps a number under.
 * A boolean is a flag (hasPassword: true), kept as redactText keeps it. Structured credentials, like a cookie as
 * `{ name, value }`, are blanked whole; a schema is walked instead, with its value keywords (SCHEMA_VALUE_KEYWORDS) blanked
 * at any depth. In its `properties` maps the keys are property names, so a property named `default` or `enum` is walked as a schema,
 * an object or a boolean (`default: false`, which JSON Schema allows).
 */
function entryRule(
  key: string,
  child: ValueShape,
  inCredentialSchema: boolean,
  isPropertyMap: boolean,
): 'redact' | { inCredentialSchema: boolean; isPropertyMap: boolean } {
  const words = credentialKeyWords(key);
  const credentialKey = SECRET_KEY.test(words);
  const isCount = child.kind === 'number' && words.endsWith('token') && !AUTH_TOKEN_KEY.test(words);
  const isFlag = child.kind === 'null' || child.kind === 'boolean';
  if (credentialKey && !isCount && !isFlag && !(child.kind === 'object' && child.isSchema())) return 'redact';
  const isPropertySchema = isPropertyMap && (child.kind === 'object' || child.kind === 'boolean');
  if (inCredentialSchema && !isPropertySchema && SCHEMA_VALUE_KEYWORDS.has(key)) return 'redact';
  return {
    inCredentialSchema: inCredentialSchema || (credentialKey && child.kind === 'object' && child.isSchema()),
    isPropertyMap: inCredentialSchema && !isPropertyMap && key === 'properties',
  };
}

/** A value in JSON text with its span [start, end), so a replacement leaves every other byte as it was. */
type JsonNode = { start: number; end: number } & (
  | { kind: 'object'; entries: { key: string; value: JsonNode }[] }
  | { kind: 'array'; items: JsonNode[] }
  | { kind: 'string'; value: string }
  | { kind: 'number' | 'boolean' | 'null' }
);

const JSON_WHITESPACE = /[ \t\n\r]*/y;
const JSON_STRING = /"(?:[^"\\]|\\[\s\S])*"/y;
const JSON_NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * Bounds on the JSON text parseJsonText scans: 5x a tool result's cap (MAX_TOOL_RESULT_CHARS, 200_000, in
 * src/lib/agent/mcp-server.ts) and far deeper than any tool result or arguments nest, yet well inside the stack. Valid JSON
 * text past either, or quoted inside MAX_JSON_TEXT_DEPTH or more levels of JSON text, is replaced whole with a marker
 * (JSON_TEXT_TOO_LARGE / _TOO_DEEP / _QUOTED_TOO_DEEP): it cannot be checked, so none of it is kept, and the trajectory is still saved.
 */
const MAX_JSON_TEXT_CHARS = 1_000_000;
const MAX_JSON_TEXT_NESTING = 256;
/**
 * How many levels of JSON text inside JSON text redactSecrets parses (a tool call's arguments quoting a result, say).
 * Each level is a strictly shorter string, so this bounds the work; JSON text quoted this many levels deep or more is not
 * scanned but replaced whole with JSON_TEXT_QUOTED_TOO_DEEP, so it fails closed rather than falling back to redactText.
 */
const MAX_JSON_TEXT_DEPTH = 4;
export const JSON_TEXT_TOO_LARGE = `[redacted: JSON text over ${MAX_JSON_TEXT_CHARS} chars, not scanned]`;
export const JSON_TEXT_TOO_DEEP = `[redacted: JSON text nested over ${MAX_JSON_TEXT_NESTING} levels, not scanned]`;
export const JSON_TEXT_QUOTED_TOO_DEEP = `[redacted: JSON text quoted ${MAX_JSON_TEXT_DEPTH} or more levels deep, not scanned]`;
type JsonTextMarker = typeof JSON_TEXT_TOO_LARGE | typeof JSON_TEXT_TOO_DEEP | typeof JSON_TEXT_QUOTED_TOO_DEEP;

/** Whether valid JSON `text` nests objects and arrays more than `max` levels deep, in one pass without recursion. */
function jsonNestingExceeds(text: string, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i++; // \ escapes the next char
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) {
      inString = true;
    } else if (c === 0x7b || c === 0x5b) {
      if (++depth > max) return true;
    } else if (c === 0x7d || c === 0x5d) {
      depth--;
    }
  }
  return false;
}

/**
 * `text` as a tree of spans, when the whole of it (surrounding whitespace aside) is a JSON object or array (a tool result
 * or tool arguments as text), else undefined. JSON.parse checks it is valid JSON first, so the scan below only splits it.
 * Numbers stay lexemes and duplicate keys stay separate entries, so nothing is rounded or collapsed.
 * `jsonDepth` is how many levels of JSON text `text` is quoted inside.
 */
function parseJsonText(text: string, jsonDepth: number): JsonNode | JsonTextMarker | undefined {
  const trimmed = text.trim();
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if (!((first === '{' && last === '}') || (first === '[' && last === ']'))) return undefined;
  try {
    JSON.parse(text);
  } catch {
    return undefined;
  }
  // The scan below matches a string literal with one regex and recurses per nesting level, both of which overflow the
  // stack on pathological input (a ~10M-char literal, ~3000 levels), so larger or deeper text is not scanned.
  if (text.length > MAX_JSON_TEXT_CHARS) return JSON_TEXT_TOO_LARGE;
  if (jsonDepth >= MAX_JSON_TEXT_DEPTH) return JSON_TEXT_QUOTED_TOO_DEEP;
  if (jsonNestingExceeds(text, MAX_JSON_TEXT_NESTING)) return JSON_TEXT_TOO_DEEP;
  let i = 0;
  const skip = (re: RegExp): number => {
    re.lastIndex = i;
    re.exec(text);
    return (i = re.lastIndex);
  };
  const value = (): JsonNode => {
    const start = skip(JSON_WHITESPACE);
    const c = text[i];
    if (c === '{' || c === '[') {
      i++;
      const entries: { key: string; value: JsonNode }[] = [];
      const items: JsonNode[] = [];
      const close = c === '{' ? '}' : ']';
      skip(JSON_WHITESPACE);
      while (text[i] !== close) {
        if (c === '{') {
          const keyStart = skip(JSON_WHITESPACE);
          const key = JSON.parse(text.slice(keyStart, skip(JSON_STRING))) as string;
          skip(JSON_WHITESPACE);
          i++; // :
          entries.push({ key, value: value() });
        } else {
          items.push(value());
        }
        skip(JSON_WHITESPACE);
        if (text[i] === ',') i++;
        skip(JSON_WHITESPACE);
      }
      i++;
      return c === '{' ? { kind: 'object', start, end: i, entries } : { kind: 'array', start, end: i, items };
    }
    if (c === '"') return { kind: 'string', start, end: skip(JSON_STRING), value: JSON.parse(text.slice(start, i)) as string };
    if (c === 't' || c === 'f' || c === 'n') {
      const word = c === 't' ? 'true' : c === 'f' ? 'false' : 'null';
      i += word.length;
      return { kind: word === 'null' ? 'null' : 'boolean', start, end: i };
    }
    return { kind: 'number', start, end: skip(JSON_NUMBER) };
  };
  return value();
}

/** `node` as a JS value, for isJsonSchema. Only called on an object without duplicate keys at its own level. */
function jsonNodeValue(node: JsonNode, text: string): unknown {
  switch (node.kind) {
    case 'object': return Object.fromEntries(node.entries.map((e) => [e.key, jsonNodeValue(e.value, text)]));
    case 'array': return node.items.map((item) => jsonNodeValue(item, text));
    case 'string': return node.value;
    default: return JSON.parse(text.slice(node.start, node.end)) as unknown;
  }
}

/** A JSON-text value's shape. An object with a duplicate key is never a schema, so under a credential-named key it is blanked whole. */
function jsonNodeShape(node: JsonNode, text: string): ValueShape {
  return {
    kind: node.kind,
    isSchema: () => node.kind === 'object'
      && new Set(node.entries.map((e) => e.key)).size === node.entries.length
      && isJsonSchema(jsonNodeValue(node, text) as object),
  };
}

/**
 * A deep copy of `value` with every string redacted, and the values entryRule picks replaced.
 * A string that is wholly a JSON object or array (tool results and arguments in `messages` and `transcript`), surrounding
 * whitespace allowed, is walked with the same rules in place: each replaced value's span is swapped for `"[redacted]"`, or a
 * redacted string for its re-escaped JSON.stringify form, and every other byte (number lexemes, duplicate keys, spacing, escapes)
 * is kept; redactText then runs over the whole text, as it did before. Other strings, and JSON inside prose, get redactText only.
 * JSON text too large, too deeply nested or quoted too deep to scan safely is replaced whole with a marker
 * (JSON_TEXT_TOO_LARGE / _TOO_DEEP / _QUOTED_TOO_DEEP).
 */
export function redactSecrets<T>(value: T, secrets: readonly string[] = secretsFromEnv()): T {
  const walkText = (text: string, inCredentialSchema: boolean, jsonDepth: number): string => {
    const root = parseJsonText(text, jsonDepth);
    if (!root) return redactText(text, secrets);
    if (typeof root === 'string') return root;
    const edits: [start: number, end: number, replacement: string][] = [];
    const walkNode = (node: JsonNode, inSchema: boolean, isPropertyMap: boolean): void => {
      if (node.kind === 'string') {
        const out = walkText(node.value, inSchema, jsonDepth + 1);
        if (out !== node.value) edits.push([node.start, node.end, JSON.stringify(out)]);
      } else if (node.kind === 'array') {
        for (const item of node.items) walkNode(item, inSchema, false);
      } else if (node.kind === 'object') {
        for (const { key, value: child } of node.entries) {
          const rule = entryRule(key, jsonNodeShape(child, text), inSchema, isPropertyMap);
          if (rule === 'redact') edits.push([child.start, child.end, JSON.stringify(REDACTED)]);
          else walkNode(child, rule.inCredentialSchema, rule.isPropertyMap);
        }
      }
    };
    walkNode(root, inCredentialSchema, false);
    // Edits come in text order and never overlap: a replaced value is not walked into.
    let out = '';
    let at = 0;
    for (const [start, end, replacement] of edits) {
      out += text.slice(at, start) + replacement;
      at = end;
    }
    return redactText(out + text.slice(at), secrets);
  };
  const walk = (v: unknown, inCredentialSchema: boolean, isPropertyMap: boolean, jsonDepth: number): unknown => {
    if (typeof v === 'string') return walkText(v, inCredentialSchema, jsonDepth);
    if (Array.isArray(v)) return v.map((child) => walk(child, inCredentialSchema, false, jsonDepth));
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v).map(([k, child]) => {
          const rule = entryRule(k, valueShape(child), inCredentialSchema, isPropertyMap);
          return [k, rule === 'redact' ? REDACTED : walk(child, rule.inCredentialSchema, rule.isPropertyMap, jsonDepth)];
        }),
      );
    }
    return v;
  };
  return walk(value, false, false, 0) as T;
}
