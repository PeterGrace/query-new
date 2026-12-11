import { isMap, isScalar, isSeq, parseDocument, type Document, type YAMLMap, type YAMLSeq } from 'yaml';
import { z } from 'zod';
import { OrgYamlSchema, type AuthProvider, type AuthSections } from './schema';

// The fields Settings → Admin → Company & sign-in edits: org.displayName,
// org.allowedEmailDomains and auth.providers, and the org.yaml edit that
// writes them. Every other key of `org` (id, appUrl, settings, ...) and every
// other section keeps whatever the stored file says.

const OrgSectionSchema = OrgYamlSchema.shape.org.unwrap();

/** What the form sends. Strict, like saving; the rule tying providers to domains is checked on save. */
export const SignInFormSchema = z.strictObject({
  displayName: OrgSectionSchema.shape.displayName,
  allowedEmailDomains: OrgSectionSchema.shape.allowedEmailDomains,
  providers: OrgYamlSchema.shape.auth.unwrap().shape.providers,
});
export type SignInForm = z.infer<typeof SignInFormSchema>;

/** The form's view of the stored sign-in sections. */
export function signInFormFromSections(sections: AuthSections): SignInForm {
  return {
    displayName: sections.org.displayName,
    allowedEmailDomains: [...sections.org.allowedEmailDomains],
    providers: sections.auth.providers.map((p) => ({ ...p })),
  };
}

export class SignInYamlEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignInYamlEditError';
  }
}

// Schema order, so a key the form adds lands next to its neighbours rather than at the end.
const ORG_KEY_ORDER = ['id', 'displayName', 'allowedEmailDomains'];

function setOrgKey(doc: Document, key: string, value: unknown): void {
  const org = doc.get('org', true);
  if (!isMap(org)) {
    // No section yet (or a null/scalar one): start it.
    doc.set('org', doc.createNode({ [key]: value }));
    return;
  }
  const map = org as YAMLMap;
  const earlier = ORG_KEY_ORDER.slice(0, ORG_KEY_ORDER.indexOf(key));
  const index = map.items.findLastIndex((pair) => isScalar(pair.key) && earlier.includes(String(pair.key.value)));
  map.items.splice(index + 1, 0, doc.createPair(key, value));
}

/** Sets a list of scalars item by item, so the list keeps its style (flow or block) and comments. */
function setScalarList(doc: Document, path: string[], values: readonly string[], add: (values: string[]) => void): void {
  const seq = doc.getIn(path, true);
  if (!isSeq(seq)) {
    add([...values]);
    return;
  }
  const items = (seq as YAMLSeq).items;
  values.forEach((value, i) => {
    if (i < items.length) doc.setIn([...path, i], value);
    else (seq as YAMLSeq).add(doc.createNode(value));
  });
  items.splice(values.length);
}

/**
 * Sets one provider entry. An entry of the same type is edited key by key, so
 * its comments survive; one of another type (or not a mapping) is replaced.
 */
function setProvider(doc: Document, seq: YAMLSeq, i: number, provider: AuthProvider): void {
  const existing = seq.items[i];
  const sameType = isMap(existing) && (existing as YAMLMap).get('type') === provider.type;
  if (!sameType) {
    if (i < seq.items.length) seq.items[i] = doc.createNode(provider);
    else seq.add(doc.createNode(provider));
    return;
  }
  const map = existing as YAMLMap;
  const entries = Object.entries(provider).filter(([, value]) => value !== undefined);
  for (const pair of [...map.items]) {
    const key = isScalar(pair.key) ? String(pair.key.value) : null;
    if (key === null || !entries.some(([k]) => k === key)) map.delete(pair.key);
  }
  for (const [key, value] of entries) {
    if (map.has(key)) map.set(key, value);
    else map.add(doc.createPair(key, value));
  }
}

/**
 * `orgYaml` with org.displayName, org.allowedEmailDomains and auth.providers
 * set to `form`, and nothing else changed: comments, key order, quoting and
 * the other keys and sections are kept. Validates nothing beyond YAML syntax:
 * saving the result runs the strict org config validation.
 */
export function setSignInInOrgYaml(orgYaml: string, form: SignInForm): string {
  const doc = parseDocument(orgYaml);
  if (doc.errors.length > 0) {
    throw new SignInYamlEditError(`The stored org.yaml isn't valid YAML (${doc.errors[0].message}); fix it through the org config import first`);
  }
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new SignInYamlEditError("The stored org.yaml isn't a mapping; fix it through the org config import first");
  }

  const org = doc.get('org', true);
  if (form.displayName === undefined) {
    if (isMap(org)) (org as YAMLMap).delete('displayName');
  } else if (isMap(org) && (org as YAMLMap).has('displayName')) {
    // Edits the existing scalar in place, keeping its quoting and comment.
    doc.setIn(['org', 'displayName'], form.displayName);
  } else {
    setOrgKey(doc, 'displayName', form.displayName);
  }

  setScalarList(doc, ['org', 'allowedEmailDomains'], form.allowedEmailDomains, (values) => {
    const current = doc.get('org', true);
    if (isMap(current) && (current as YAMLMap).has('allowedEmailDomains')) {
      doc.setIn(['org', 'allowedEmailDomains'], doc.createNode(values));
    } else if (values.length > 0) {
      setOrgKey(doc, 'allowedEmailDomains', values);
    }
  });

  const auth = doc.get('auth', true);
  const providers = isMap(auth) ? (auth as YAMLMap).get('providers', true) : undefined;
  if (isSeq(providers)) {
    const seq = providers as YAMLSeq;
    form.providers.forEach((provider, i) => setProvider(doc, seq, i, provider));
    seq.items.splice(form.providers.length);
  } else if (isMap(auth) && (auth as YAMLMap).has('providers')) {
    (auth as YAMLMap).set('providers', doc.createNode(form.providers));
  } else if (form.providers.length > 0) {
    // No list yet (an absent one is the default, []): start it.
    if (isMap(auth)) (auth as YAMLMap).set('providers', doc.createNode(form.providers));
    else doc.set('auth', doc.createNode({ providers: form.providers }));
  }

  // Without these, untouched flow sequences ([a, b]) would be reprinted as
  // [ a, b ], and long strings folded onto two lines.
  return doc.toString({ flowCollectionPadding: false, lineWidth: 0 });
}
