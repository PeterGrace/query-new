import { Document, isMap, isNode, isScalar, parseDocument, type YAMLMap } from 'yaml';
import { z } from 'zod';
import { OrgYamlSchema, SECRET_REF_PATTERN, SecretRefSchema, type PackIntegrationSettings } from './schema';

// The settings form Settings → Admin → Connectors generates for each key of
// org.yaml's `integrations` section, and the org.yaml edit that saves one.
// Generated from the integration's zod schema, so a connector added to the
// schema gets a form without UI code; fields of a kind the form can't render
// are edited through the connector's YAML instead.

const IntegrationsSchema = OrgYamlSchema.shape.integrations.unwrap();
const INTEGRATION_SCHEMAS = IntegrationsSchema.shape;

export type IntegrationName = keyof typeof INTEGRATION_SCHEMAS;

/** The integrations the app has itself, not from the build's org pack (PackIntegrationSettings). */
export type BuiltInIntegrationName = Exclude<IntegrationName, keyof PackIntegrationSettings>;

/** An integration's settings schema. */
function settingsSchema(name: IntegrationName): z.ZodObject {
  return INTEGRATION_SCHEMAS[name].unwrap() as z.ZodObject;
}

/** Every key of `integrations`, in schema order. */
export const INTEGRATION_NAMES = Object.keys(INTEGRATION_SCHEMAS) as IntegrationName[];

export function isIntegrationName(name: string): name is IntegrationName {
  return Object.hasOwn(INTEGRATION_SCHEMAS, name);
}

export type ConnectorFieldKind = 'string' | 'secret' | 'enum' | 'boolean' | 'string-array';

export interface ConnectorField {
  name: string;
  kind: ConnectorFieldKind;
  description?: string;
  /** For 'enum'. */
  options?: string[];
  /** The schema's default, shown while the stored settings leave the field unset. */
  defaultValue?: unknown;
}

export interface ConnectorFormSpec {
  fields: ConnectorField[];
  /** Fields the form can't render (numbers, unions, ...): edited in YAML. */
  yamlOnly: string[];
}

const WRAPPERS = new Set(['optional', 'default', 'prefault', 'nullable']);

function fieldOf(name: string, schema: z.ZodType): ConnectorField | null {
  let inner = schema as z.ZodType;
  let defaultValue: unknown;
  while (WRAPPERS.has(inner.def.type)) {
    const def = inner.def as unknown as { type: string; innerType: z.ZodType; defaultValue?: unknown };
    if (def.type === 'default' && defaultValue === undefined) defaultValue = def.defaultValue;
    inner = def.innerType;
  }
  const base = { name, ...(schema.description ? { description: schema.description } : {}), ...(defaultValue !== undefined ? { defaultValue } : {}) };
  // By identity: a secret ref is a string the form must offer as a picker, never as free text.
  if (inner === SecretRefSchema) return { ...base, kind: 'secret' };
  switch (inner.def.type) {
    case 'string':
      return { ...base, kind: 'string' };
    case 'boolean':
      return { ...base, kind: 'boolean' };
    case 'enum':
      return { ...base, kind: 'enum', options: (inner as z.ZodEnum).options.map(String) };
    case 'array': {
      const element = (inner as z.ZodArray<z.ZodType>).element;
      return element.def.type === 'string' && element !== SecretRefSchema ? { ...base, kind: 'string-array' } : null;
    }
    default:
      return null;
  }
}

/** The form for integration `name`, from its schema. */
export function connectorFormSpec(name: IntegrationName): ConnectorFormSpec {
  const shape = settingsSchema(name).shape as Record<string, z.ZodType>;
  const fields: ConnectorField[] = [];
  const yamlOnly: string[] = [];
  for (const [key, schema] of Object.entries(shape)) {
    const field = fieldOf(key, schema);
    if (field) fields.push(field);
    else yamlOnly.push(key);
  }
  return { fields, yamlOnly };
}

export interface ConnectorSettingsIssue {
  path: string;
  message: string;
}

/** Strict validation of one integration's settings, as saving the whole config would do. */
export function validateIntegrationSettings(
  name: IntegrationName,
  settings: unknown,
): { ok: true; settings: NonNullable<z.infer<(typeof INTEGRATION_SCHEMAS)[IntegrationName]>> } | { ok: false; issues: ConnectorSettingsIssue[] } {
  const parsed = settingsSchema(name).safeParse(settings);
  if (parsed.success) return { ok: true, settings: parsed.data as NonNullable<z.infer<(typeof INTEGRATION_SCHEMAS)[IntegrationName]>> };
  return { ok: false, issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
}

/**
 * The well-formed secret references in `settings`, by field. A value that
 * isn't one is left out, since it may be a secret pasted in by mistake:
 * validation reports it without echoing it.
 */
export function secretRefsOf(name: IntegrationName, settings: Record<string, unknown>): { field: string; ref: string }[] {
  const isRef = (ref: unknown): ref is string => typeof ref === 'string' && SECRET_REF_PATTERN.test(ref);
  const top = connectorFormSpec(name)
    .fields.filter((f) => f.kind === 'secret')
    .flatMap((f) => (isRef(settings[f.name]) ? [{ field: f.name, ref: settings[f.name] as string }] : []));
  // Lists of objects (integrations.mcp.servers): their items' secret fields, as "servers.0.tokenRef".
  const shape = settingsSchema(name).shape as Record<string, z.ZodType>;
  const nested = Object.entries(shape).flatMap(([key, schema]) => {
    const fields = itemSecretFields(schema);
    const items = settings[key];
    if (fields.length === 0 || !Array.isArray(items)) return [];
    return items.flatMap((item, i) => {
      const record = item !== null && typeof item === 'object' ? (item as Record<string, unknown>) : {};
      return fields.flatMap((f) => (isRef(record[f]) ? [{ field: `${key}.${i}.${f}`, ref: record[f] as string }] : []));
    });
  });
  return [...top, ...nested];
}

function unwrapped(schema: z.ZodType): z.ZodType {
  let inner = schema;
  while (WRAPPERS.has(inner.def.type)) inner = (inner.def as unknown as { innerType: z.ZodType }).innerType;
  return inner;
}

/** For a list of objects: the secret ref fields of its items. */
function itemSecretFields(schema: z.ZodType): string[] {
  const list = unwrapped(schema);
  if (list.def.type !== 'array') return [];
  const item = unwrapped((list as z.ZodArray<z.ZodType>).element);
  if (item.def.type !== 'object') return [];
  return Object.entries((item as z.ZodObject).shape as Record<string, z.ZodType>)
    .filter(([, field]) => unwrapped(field) === SecretRefSchema)
    .map(([key]) => key);
}

export class ConnectorYamlEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConnectorYamlEditError';
  }
}

// Untouched nodes must print as written: without these, flow sequences ([a, b])
// would come back as [ a, b ] and long strings would be folded onto two lines.
const PRINT_OPTIONS = { flowCollectionPadding: false, lineWidth: 0 } as const;

function parseOrgYaml(orgYaml: string): Document {
  const doc = parseDocument(orgYaml);
  if (doc.errors.length > 0) {
    throw new ConnectorYamlEditError(`The stored org.yaml isn't valid YAML (${doc.errors[0].message}); fix it through the org config import first`);
  }
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new ConnectorYamlEditError("The stored org.yaml isn't a mapping; fix it through the org config import first");
  }
  return doc;
}

/** One stored integration as written: its raw settings (no defaults filled in) and its YAML text, comments kept. */
export interface StoredIntegration {
  settings: Record<string, unknown>;
  yaml: string;
}

/** The integrations org.yaml sets, by name, as written. Names this build doesn't know are left out. */
export function storedIntegrations(orgYaml: string): Partial<Record<IntegrationName, StoredIntegration>> {
  const doc = parseOrgYaml(orgYaml);
  const section = doc.get('integrations', true);
  const out: Partial<Record<IntegrationName, StoredIntegration>> = {};
  if (!isMap(section)) return out;
  for (const pair of (section as YAMLMap).items) {
    const name = isScalar(pair.key) ? String(pair.key.value) : null;
    if (name === null || !isIntegrationName(name)) continue;
    const sub = new Document();
    sub.contents = pair.value as Document['contents'];
    const settings = sub.toJS();
    out[name] = {
      // A key written with no value (`linear:`) reads as null: no settings yet.
      settings: settings !== null && typeof settings === 'object' && !Array.isArray(settings) ? settings : {},
      yaml: settings === null ? '' : sub.toString(PRINT_OPTIONS),
    };
  }
  return out;
}

/** An edit from the form (a settings object) or from the YAML editor (the section's text). */
export type ConnectorEdit = { settings: Record<string, unknown> } | { yaml: string };

/** The settings an edit sets; throws ConnectorYamlEditError for YAML that isn't a mapping. */
export function settingsOfEdit(edit: ConnectorEdit): Record<string, unknown> {
  if ('settings' in edit) return withoutUndefined(edit.settings);
  return parseSectionYaml(edit.yaml).toJS() ?? {};
}

function parseSectionYaml(yaml: string): Document {
  const sub = parseDocument(yaml);
  if (sub.errors.length > 0) throw new ConnectorYamlEditError(`Not valid YAML: ${sub.errors[0].message}`);
  if (sub.contents !== null && !isMap(sub.contents)) throw new ConnectorYamlEditError('The settings must be a YAML mapping (key: value lines)');
  return sub;
}

function withoutUndefined(settings: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(settings).filter(([, v]) => v !== undefined));
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * `orgYaml` with integrations.<name> set by `edit`, and nothing else changed:
 * comments, key order and the other integrations and sections are kept. A
 * form edit changes the section key by key (untouched keys keep their style
 * and comments); a YAML edit replaces it with the given text, comments
 * included. Validates nothing beyond YAML syntax: saving the result runs the
 * strict org config validation.
 */
export function setIntegrationInOrgYaml(orgYaml: string, name: IntegrationName, edit: ConnectorEdit): string {
  const doc = parseOrgYaml(orgYaml);
  let node: unknown;
  if ('yaml' in edit) {
    const sub = parseSectionYaml(edit.yaml);
    node = sub.contents ?? doc.createNode({});
    // A comment above the first key belongs to the document, not the mapping.
    if (sub.commentBefore && isMap(node)) (node as YAMLMap).commentBefore = sub.commentBefore;
  }

  const section = doc.get('integrations', true);
  if (!isMap(section)) {
    doc.set('integrations', doc.createNode({}));
  }
  const integrations = doc.get('integrations', true) as YAMLMap;
  // `integrations: {}` is a flow map; a section added to it should print as a block.
  if (integrations.items.length === 0) integrations.flow = false;

  if (node !== undefined) {
    integrations.set(name, node);
  } else {
    const settings = settingsOfEdit(edit);
    const existing = integrations.get(name, true);
    if (!isMap(existing)) {
      integrations.set(name, doc.createNode(settings));
    } else {
      const map = existing as YAMLMap;
      for (const pair of [...map.items]) {
        const key = isScalar(pair.key) ? String(pair.key.value) : null;
        if (key === null || !(key in settings)) map.delete(pair.key);
      }
      for (const [key, value] of Object.entries(settings)) {
        const current = map.get(key, true);
        if (!map.has(key)) map.add(doc.createPair(key, value));
        // Only changed values, so an unchanged list keeps its style (flow or block) and comments.
        else if (!isNode(current) || !sameValue(current.toJSON(), value)) map.set(key, doc.createNode(value));
      }
    }
  }

  return doc.toString(PRINT_OPTIONS);
}
