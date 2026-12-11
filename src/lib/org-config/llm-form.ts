import { isMap, isScalar, isSeq, parseDocument, type Document, type YAMLMap, type YAMLSeq } from 'yaml';
import { OrgConfigError, readStoredOrgConfig, type StoredOrgConfigFiles } from './loader';
import { DEFAULT_BOLT_BASE_URL, isFirstPartyLlmHost, OrgYamlSchema, type LlmProviderEntry, type LlmSection } from './schema';

// org.yaml's `llm` section as Settings → Admin → LLM edits it, and the edit
// itself. The form edits the whole section; the edit keeps the stored file's
// comments, key order and quoting, and every other section.

/** What the form sends: the `llm` section itself, validated as strictly as saving it. */
export const LlmFormSchema = OrgYamlSchema.shape.llm.unwrap();


/** The `llm` section of a stored version, or null when it has none or it doesn't validate. */
export function storedLlmSection(row: StoredOrgConfigFiles | null): LlmSection | null {
  const section = row ? readStoredOrgConfig(row).sections.llm : undefined;
  return section instanceof OrgConfigError ? null : (section ?? null);
}

/**
 * Why the form may not send `llm`'s API key to its base URL, or null. A base URL
 * off api.anthropic.com, api.openai.com, openrouter.ai and the Bedrock endpoints receives the key, and the
 * form offers every org secret, so a new base URL or key there would let an
 * admin send any secret to any host (Test sends it at once and shows the
 * reply). The form only keeps the stored pairing of the two; a new one goes
 * through the org config import.
 */
export function offHostKeyRefusal(llm: LlmSection, stored: LlmSection | null): string | null {
  const host = newOffHostKeyHost(llm, stored);
  if (!host) return null;
  return (
    `${host} is not api.anthropic.com, api.openai.com, openrouter.ai or a Bedrock endpoint, and it would receive the API key. ` +
    'This page only keeps the stored base URL and API key there; set a new pairing through the org config import'
  );
}

/**
 * offHostKeyRefusal for the org config import, the one way to set a new
 * pairing: refused unless the import confirms it with "allowOffHostKey": true.
 */
export function offHostKeyImportRefusal(llm: LlmSection, stored: LlmSection | null): string | null {
  const host = newOffHostKeyHost(llm, stored);
  if (!host) return null;
  return (
    `${host} is not api.anthropic.com, api.openai.com, openrouter.ai or a Bedrock endpoint, and it would receive the API key (${llm.apiKeyRef}), which the stored config doesn't send there. ` +
    'Check the base URL and key, then send "allowOffHostKey": true to save them'
  );
}

// Where the key goes. Bolt's default endpoint, unlike the others' (openai's is api.openai.com), is off the first-party hosts.
const keyUrl = (llm: LlmSection) => llm.baseUrl ?? (llm.provider === 'bolt' ? DEFAULT_BOLT_BASE_URL : undefined);

/** The base URL's host when it is off the first-party hosts and isn't the stored pairing with this key; else null. */
function newOffHostKeyHost(llm: LlmSection, stored: LlmSection | null): string | null {
  const url = keyUrl(llm);
  if (!url || isFirstPartyLlmHost(url)) return null;
  if (stored && keyUrl(stored) === url && stored.apiKeyRef === llm.apiKeyRef) return null;
  return new URL(url).hostname;
}

// Each provider's deployment key, the default apiKeyRef for it. Bolt has none:
// its key is always an org secret (LlmSectionSchema).
const PROVIDER_ENV_KEYS: Partial<Record<LlmSection['provider'], string>> = {
  anthropic: 'env:ANTHROPIC_API_KEY',
  bedrock: 'env:AWS_BEARER_TOKEN_BEDROCK',
  openai: 'env:OPENAI_API_KEY',
  openrouter: 'env:OPENROUTER_API_KEY',
};

const PROVIDER_NAMES: Record<LlmSection['provider'], string> = { anthropic: 'Anthropic', bedrock: 'Bedrock', bolt: 'Bolt', openai: 'OpenAI', openrouter: 'OpenRouter' };

/**
 * Why `llm` may not use its API key, or null: another provider's deployment
 * key (provider anthropic with env:AWS_BEARER_TOKEN_BEDROCK, or the reverse)
 * would be sent to this provider's endpoint, which rejects it.
 */
export function crossProviderKeyRefusal(llm: LlmSection): string | null {
  for (const provider of Object.keys(PROVIDER_ENV_KEYS) as LlmSection['provider'][]) {
    const ref = PROVIDER_ENV_KEYS[provider];
    if (ref && provider !== llm.provider && llm.apiKeyRef === ref) {
      const target = PROVIDER_NAMES[llm.provider];
      const wayOut = PROVIDER_ENV_KEYS[llm.provider] ? `Leave the key unset for the deployment's ${target} key, or pick an org secret` : 'Pick an org secret';
      return `${ref.slice('env:'.length)} is the deployment's ${PROVIDER_NAMES[provider]} key, and this config would send it to ${target}. ${wayOut}`;
    }
  }
  return null;
}

/** One provider of a section, as the key rules see it: where its settings are (`providers.0.`, or '' for the top level) and the provider as a section of its own. */
export interface LlmEndpointSection {
  at: string;
  section: LlmSection;
  /** The stored provider of the same id (or the stored top level), as a section; null when there is none. */
  stored: LlmSection | null;
}

/** The top-level provider of `llm`, then each llm.providers[] entry, each paired with its stored counterpart. */
export function llmEndpointSections(llm: LlmSection, stored: LlmSection | null): LlmEndpointSection[] {
  return [
    { at: '', section: llm, stored },
    ...(llm.providers ?? []).map((p, i) => {
      const storedEntry = stored?.providers?.find((s) => s.id === p.id);
      return { at: `providers.${i}.`, section: asSection(llm, p), stored: stored && storedEntry ? asSection(stored, storedEntry) : null };
    }),
  ];
}

/** `entry` as a section of its own, for the rules written against the top-level provider fields. */
export function asSection(llm: LlmSection, entry: LlmProviderEntry): LlmSection {
  const { id: _id, ...endpoint } = entry;
  return { ...llm, region: undefined, baseUrl: undefined, inferenceProfile: undefined, apiKeyRef: undefined, ...endpoint, providers: [] };
}

export class LlmYamlEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmYamlEditError';
  }
}

// Schema order, so a key the form adds lands next to its neighbours rather than at the end.
const LLM_KEY_ORDER = ['provider', 'apiKeyRef', 'region', 'baseUrl', 'inferenceProfile', 'providers', 'models', 'defaultModel', 'fastModel', 'judgeModel'];
const MODEL_KEY_ORDER = ['id', 'model', 'provider', 'label', 'description', 'adminOnly', 'enabled', 'workspaceId', 'fallbacks'];
const PROVIDER_KEY_ORDER = ['id', 'provider', 'apiKeyRef', 'region', 'baseUrl', 'inferenceProfile'];

// Values a model entry's absent key already means: not written into an entry
// that doesn't already spell them out.
const MODEL_DEFAULTS: Record<string, unknown> = { adminOnly: false, enabled: true };

function insertInOrder(doc: Document, map: YAMLMap, order: readonly string[], key: string, value: unknown): void {
  const earlier = order.slice(0, order.indexOf(key));
  const index = map.items.findLastIndex((pair) => isScalar(pair.key) && earlier.includes(String(pair.key.value)));
  map.items.splice(index + 1, 0, doc.createPair(key, value));
}

/**
 * Sets `key` in `map` to `value`: undefined (or an empty list, every list's
 * default) removes it, an existing scalar is edited in place (keeping its
 * quoting and comment), and a missing key is added in schema order unless
 * `value` is what its absence already means.
 */
function setKey(doc: Document, map: YAMLMap, order: readonly string[], defaults: Record<string, unknown>, key: string, value: unknown): void {
  if (value === undefined || (Array.isArray(value) && value.length === 0)) {
    map.delete(key);
  } else if (map.has(key)) {
    map.set(key, value);
  } else if (defaults[key] !== value) {
    insertInOrder(doc, map, order, key, value);
  }
}

type Entry = { id: string } & Record<string, unknown>;

const entryPairs = (entry: Entry, order: readonly string[]): [string, unknown][] => order.map((key) => [key, entry[key]]);

/** A new list entry, without the keys whose value is the default. */
function newEntryNode(doc: Document, entry: Entry, order: readonly string[], defaults: Record<string, unknown>) {
  const pairs = entryPairs(entry, order).filter(([key, value]) => value !== undefined && defaults[key] !== value && !(Array.isArray(value) && value.length === 0));
  return doc.createNode(Object.fromEntries(pairs));
}

/**
 * Sets the list `llm.<key>` (`models`, `providers`) entry by entry. A stored
 * entry is matched by id, wherever it was in the list, and edited key by key,
 * so its comments survive a removal or reorder around it; a new id gets a new
 * entry.
 */
function setEntries(doc: Document, llm: YAMLMap, key: string, entries: readonly Entry[], order: readonly string[], defaults: Record<string, unknown>): void {
  const seq = llm.get(key, true);
  if (entries.length === 0) {
    // An empty list is the default.
    llm.delete(key);
    return;
  }
  if (!isSeq(seq)) {
    llm.delete(key);
    insertInOrder(doc, llm, LLM_KEY_ORDER, key, entries.map((e) => newEntryNode(doc, e, order, defaults)));
    return;
  }
  const stored = (seq as YAMLSeq).items.filter(isMap) as YAMLMap[];
  (seq as YAMLSeq).items = entries.map((entry) => {
    const existing = stored.find((item) => item.get('id') === entry.id);
    if (!existing) return newEntryNode(doc, entry, order, defaults);
    for (const [k, value] of entryPairs(entry, order)) setKey(doc, existing, order, defaults, k, value);
    return existing;
  });
}

/**
 * `orgYaml` with its `llm` section set to `llm`, and nothing else changed:
 * comments, key order, quoting and the other sections are kept. Validates
 * nothing beyond YAML syntax: saving the result runs the strict org config
 * validation.
 */
export function setLlmInOrgYaml(orgYaml: string, llm: LlmSection): string {
  const doc = parseDocument(orgYaml);
  if (doc.errors.length > 0) {
    throw new LlmYamlEditError(`The stored org.yaml isn't valid YAML (${doc.errors[0].message}); fix it through the org config import first`);
  }
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new LlmYamlEditError("The stored org.yaml isn't a mapping; fix it through the org config import first");
  }

  let section = doc.get('llm', true);
  if (!isMap(section)) {
    // No section yet (or a null/scalar one): start an empty one and fill it below.
    doc.set('llm', doc.createNode({}));
    section = doc.get('llm', true);
  }
  const map = section as YAMLMap;
  for (const key of LLM_KEY_ORDER) {
    if (key === 'models') setEntries(doc, map, 'models', llm.models as unknown as Entry[], MODEL_KEY_ORDER, MODEL_DEFAULTS);
    // A provider entry's provider is always written, as the top level's is below.
    else if (key === 'providers') setEntries(doc, map, 'providers', (llm.providers ?? []) as unknown as Entry[], PROVIDER_KEY_ORDER, {});
    // provider is always written, even as its default: the other settings depend on it.
    else setKey(doc, map, LLM_KEY_ORDER, {}, key, llm[key as keyof LlmSection]);
  }

  // Without these, untouched flow sequences ([a, b]) would be reprinted as [ a, b ],
  // and every line over 80 characters anywhere in the file refolded.
  return doc.toString({ flowCollectionPadding: false, lineWidth: 0 });
}
