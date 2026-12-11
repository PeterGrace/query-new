import { isMap, isScalar, parseDocument, type Document, type YAMLMap } from 'yaml';
import { OrgConfigError, readStoredOrgConfig, type StoredOrgConfigFiles } from './loader';
import { OrgYamlSchema, type EmailSection } from './schema';
import { orgSecretRef } from './secret-names';
import { listOrgSecretNames } from './secrets';

// org.yaml's `email` section as Settings → Admin → Email edits it, and the
// edit itself. The form edits the whole section; the edit keeps the stored
// file's comments, key order and quoting, and every other section. Modelled on
// llm-form.ts.

/** What the form sends: the `email` section itself, validated as strictly as saving it. */
export const EmailFormSchema = OrgYamlSchema.shape.email.unwrap();

/** The `email` section of a stored version, or null when it has none or it doesn't validate. */
export function storedEmailSection(row: StoredOrgConfigFiles | null): EmailSection | null {
  const section = row ? readStoredOrgConfig(row).sections.email : undefined;
  return section instanceof OrgConfigError ? null : (section ?? null);
}

/** A setting of the `email` section (`resend.apiKeyRef`, …) and why it can't be saved. */
export interface EmailSaveIssue {
  path: string;
  message: string;
}

/**
 * Why saving `email` would leave every email unsent; null when it can be saved.
 * The schema already takes credentials as `secret:` refs only; this checks each
 * names a secret the org has.
 */
export async function emailSaveIssue(orgId: string, email: EmailSection): Promise<EmailSaveIssue | null> {
  const refs: [string, string | undefined][] =
    email.provider === 'resend' ? [['resend.apiKeyRef', email.resend?.apiKeyRef]] : [['smtp.passwordRef', email.smtp?.passwordRef]];
  const wanted = refs.filter((r): r is [string, string] => Boolean(r[1]));
  if (wanted.length === 0) return null;
  const saved = new Set((await listOrgSecretNames(orgId)).map((s) => orgSecretRef(s.name)));
  for (const [path, ref] of wanted) {
    if (!saved.has(ref)) return { path, message: `No org secret named "${ref.slice('secret:'.length)}". Add it under Settings → Admin → Secrets first` };
  }
  return null;
}

export class EmailYamlEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmailYamlEditError';
  }
}

// Schema order, so a key the form adds lands next to its neighbours rather than at the end.
const EMAIL_KEY_ORDER = ['provider', 'from', 'replyTo', 'resend', 'smtp'];
const RESEND_KEY_ORDER = ['apiKeyRef'];
const SMTP_KEY_ORDER = ['host', 'port', 'secure', 'username', 'passwordRef'];
// Values an absent key already means: not written into a block that doesn't spell them out.
const SMTP_DEFAULTS: Record<string, unknown> = { port: 587, secure: false };

function insertInOrder(doc: Document, map: YAMLMap, order: readonly string[], key: string, value: unknown): void {
  const earlier = order.slice(0, order.indexOf(key));
  const index = map.items.findLastIndex((pair) => isScalar(pair.key) && earlier.includes(String(pair.key.value)));
  map.items.splice(index + 1, 0, doc.createPair(key, value));
}

// undefined removes the key, an existing scalar is edited in place (keeping
// its quoting and comment), a missing key is added in order unless it is the default.
function setKey(doc: Document, map: YAMLMap, order: readonly string[], defaults: Record<string, unknown>, key: string, value: unknown): void {
  if (value === undefined) map.delete(key);
  else if (map.has(key)) map.set(key, value);
  else if (defaults[key] !== value) insertInOrder(doc, map, order, key, value);
}

// A nested block (resend, smtp), edited key by key so its comments survive.
function setBlock(
  doc: Document,
  parent: YAMLMap,
  key: string,
  value: Record<string, unknown> | undefined,
  order: readonly string[],
  defaults: Record<string, unknown>,
): void {
  if (value === undefined) {
    parent.delete(key);
    return;
  }
  if (!isMap(parent.get(key, true))) {
    parent.delete(key);
    insertInOrder(doc, parent, EMAIL_KEY_ORDER, key, doc.createNode({}));
  }
  const block = parent.get(key, true) as unknown as YAMLMap;
  for (const k of order) setKey(doc, block, order, defaults, k, value[k]);
}

/**
 * `orgYaml` with its `email` section set to `email`, and nothing else changed.
 * Only the chosen provider's block is kept. Validates nothing beyond YAML
 * syntax: saving the result runs the strict org config validation.
 */
export function setEmailInOrgYaml(orgYaml: string, email: EmailSection): string {
  const doc = parseDocument(orgYaml);
  if (doc.errors.length > 0) {
    throw new EmailYamlEditError(`The stored org.yaml isn't valid YAML (${doc.errors[0].message}); fix it through the org config import first`);
  }
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new EmailYamlEditError("The stored org.yaml isn't a mapping; fix it through the org config import first");
  }

  if (!isMap(doc.get('email', true))) doc.set('email', doc.createNode({}));
  const map = doc.get('email', true) as YAMLMap;
  setKey(doc, map, EMAIL_KEY_ORDER, {}, 'provider', email.provider);
  setKey(doc, map, EMAIL_KEY_ORDER, {}, 'from', email.from);
  setKey(doc, map, EMAIL_KEY_ORDER, {}, 'replyTo', email.replyTo);
  setBlock(doc, map, 'resend', email.provider === 'resend' ? email.resend : undefined, RESEND_KEY_ORDER, {});
  setBlock(doc, map, 'smtp', email.provider === 'smtp' ? email.smtp : undefined, SMTP_KEY_ORDER, SMTP_DEFAULTS);

  // As llm-form.ts: keep untouched flow sequences and long lines as they were.
  return doc.toString({ flowCollectionPadding: false, lineWidth: 0 });
}
