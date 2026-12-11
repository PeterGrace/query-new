#!/usr/bin/env node
/**
 * Renders docs/ORG_CONFIG.md from the zod schemas in src/lib/org-config/schema.ts
 * (field tables from z.toJSONSchema, descriptions from .describe()), and
 * docs/customer/ORG_CONFIG.md, the copy Settings serves to org admins, without
 * the fields marked .meta({ packOnly: true }) (a pack's own connectors).
 *
 *   node scripts/gen-org-config-docs.mjs          # regenerate
 *   node scripts/gen-org-config-docs.mjs --check  # exit 1 if stale
 *
 * Needs Node >= 22.18, which loads the .ts schema module by stripping types.
 * The schema is loaded without any org pack's integrations: under plain Node
 * #org-pack/connector-config resolves to no-pack.ts (package.json "imports"),
 * whatever CONNECTOR_PACK a build compiles in, so the docs describe the generic
 * schema only.
 * src/lib/org-config/docs.test.ts runs the same comparison, so a stale doc
 * fails `npm test`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { DENIED_ENV_SECRET_REFS, KNOWLEDGE_MAX_CHARS, ORG_CONFIG_SCHEMA_VERSION, OrgYamlSchema, SECRET_REF_PATTERN, SemanticYamlSchema } from '../src/lib/org-config/schema.ts';

const isMain = process.argv[1] === fileURLToPath(import.meta.url);

const root = fileURLToPath(new URL('..', import.meta.url));
const outFiles = { full: join(root, 'docs/ORG_CONFIG.md'), customer: join(root, 'docs/customer/ORG_CONFIG.md') };

const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const code = (text) => '`' + text + '`';

function typeOf(s) {
  if (s.const !== undefined) return code(JSON.stringify(s.const));
  if (s.enum) return s.enum.map((v) => code(JSON.stringify(v))).join(' | ');
  if (s.pattern === SECRET_REF_PATTERN.source) return 'secret ref';
  if (s.anyOf) return s.anyOf.map(typeOf).join(' or ');
  if (s.oneOf) return 'object';
  if (s.type === 'array') return (s.items?.type === 'object' || s.items?.oneOf ? 'list' : 'list of ' + typeOf(s.items));
  if (s.type === 'object') return s.properties ? 'object' : 'map of ' + typeOf(s.additionalProperties);
  if (s.type === 'string' && s.format === 'uri') return 'url';
  if (s.type === 'string' && s.format === 'email') return 'email';
  return s.type ?? 'any';
}

/** One table row per field, depth-first; union variants are labelled by their discriminator. */
function rows(s, path, required, out) {
  if (path) {
    const isDefaulted = s.default !== undefined;
    const showDefault = isDefaulted && !(typeof s.default === 'object' && s.default !== null && !Array.isArray(s.default));
    out.push([
      code(path),
      typeOf(s),
      required && !isDefaulted ? 'yes' : '',
      showDefault ? code(JSON.stringify(s.default)) : '',
      s.description ?? '',
    ]);
  }
  const item = s.type === 'array' ? s.items : undefined;
  // A map whose values are a union (connections): one heading row per variant, under <id>.
  const value = s.type === 'object' && !s.properties ? s.additionalProperties : undefined;
  // A union: items of a list, values of a map (connections), or the field itself (a connection's auth).
  const variants = item?.oneOf ?? value?.oneOf ?? s.oneOf;
  if (variants) {
    // The discriminator: a constant in every variant (a variant can have other constants, e.g. runAs).
    const key = Object.keys(variants[0].properties).find((k) => variants.every((v) => v.properties[k]?.const !== undefined));
    for (const variant of variants) {
      const prop = variant.properties[key];
      rows({ ...variant, description: prop.description }, path + (value ? '.<id>' : '') + '[' + key + '=' + prop.const + ']', true, out);
    }
  } else if (item?.type === 'object') {
    // The item itself gets no row: its fields carry the "[]" path.
    const fields = [];
    rows(item, path + '[]', true, fields);
    out.push(...fields.slice(1));
  } else if (s.type === 'object' && s.properties) {
    for (const [key, prop] of Object.entries(s.properties)) {
      if (prop.const !== undefined && path.endsWith('[' + key + '=' + prop.const + ']')) continue; // discriminator, already in the heading path
      rows(prop, path ? path + '.' + key : key, (s.required ?? []).includes(key), out);
    }
  }
}

function dropPackOnly(s) {
  if (!s || typeof s !== 'object') return;
  if (s.properties) {
    for (const [key, prop] of Object.entries(s.properties)) {
      if (prop.packOnly) {
        delete s.properties[key];
        if (s.required) s.required = s.required.filter((k) => k !== key);
      }
    }
    Object.values(s.properties).forEach(dropPackOnly);
  }
  [s.items, s.additionalProperties, ...(s.oneOf ?? []), ...(s.anyOf ?? [])].forEach(dropPackOnly);
}

function sectionTables(schema, customer) {
  const json = z.toJSONSchema(schema, { io: 'input' });
  if (customer) dropPackOnly(json);
  return Object.entries(json.properties).flatMap(([key, prop]) => {
    const out = [];
    rows(prop, key, (json.required ?? []).includes(key), out);
    const [, ...fields] = out;
    const presence = (json.required ?? []).includes(key) && prop.default === undefined ? 'Required.' : 'Optional.';
    return [
      '### ' + code(key),
      '',
      [prop.description, presence].filter(Boolean).join(' '),
      '',
      ...(fields.length
        ? ['| Field | Type | Required | Default | Description |', '|---|---|---|---|---|', ...fields.map((r) => '| ' + r.map(cell).join(' | ') + ' |'), '']
        : ['Type: ' + typeOf(prop), '']),
    ];
  });
}

/** The full reference, or with `customer` the copy served to org admins. */
export function renderOrgConfigDocs({ customer = false } = {}) {
  return [
    customer
      ? '<!-- GENERATED by scripts/gen-org-config-docs.mjs from src/lib/org-config/schema.ts: the copy Settings serves, without pack-only fields. Do not edit. -->'
      : '<!-- GENERATED by scripts/gen-org-config-docs.mjs from src/lib/org-config/schema.ts. Do not edit. -->',
    '',
    '# Org configuration',
    '',
    'An org is configured by three files: ' + code('org.yaml') + ', ' + code('semantic.yaml') + ' and ' + code('knowledge.md') + '.',
    'A fourth, ' + code('evals.yaml') + ', holds the org\'s eval cases; see the end of this page.',
    'Every section is optional or has a default, so empty files are a valid config. A section that is not configured turns its feature off.',
    'Unknown keys are rejected. See ' + code('examples/org-config/minimal/') + ' for a complete example.',
    ...(customer ? ['A few connectors under ' + code('integrations') + ' belong to a deployment\'s own pack: ' + code('org.yaml') + ' accepts them, but they are not documented here.'] : []),
    '',
    '**Secrets are never written inline.** Fields of type *secret ref* hold a reference matching ' + code(SECRET_REF_PATTERN.source) + ':',
    code('env:NAME') + ' reads an environment variable, ' + code('secret:NAME') + ' names a key in the org secrets store.',
    code('env:') + ' refs may not name deploy-level secrets: ' +
      [...DENIED_ENV_SECRET_REFS.names.map(code), ...DENIED_ENV_SECRET_REFS.prefixes.map((p) => code(p + '*'))].join(', ') + '.',
    'The denylist only blocks deploy-level secrets. An ' + code('llm.baseUrl') + ' off Anthropic and AWS takes only a ' + code('secret:NAME') + ' key, so no ' + code('env:') + ' secret is sent there, but any stored org secret can be named for it. Likewise an OIDC ' + code('clientSecretRef') + ' takes only a ' + code('secret:NAME') + ' or ' + code('env:AUTH_OIDC_SECRET') + ' (sent only to the deployment\'s ' + code('AUTH_OIDC_ISSUER') + ').',
    'Org-config admin is therefore a trusted role.',
    '',
    '## org.yaml',
    '',
    ...sectionTables(OrgYamlSchema, customer),
    '## semantic.yaml',
    '',
    ...sectionTables(SemanticYamlSchema, customer),
    '## knowledge.md',
    '',
    'Free-text markdown context about the org, injected into the agent prompt. At most ' + KNOWLEDGE_MAX_CHARS.toLocaleString('en-US') + ' characters.',
    '',
    '## evals.yaml',
    '',
    'The org\'s eval cases: questions with the checks a correct answer must pass. Never sent to the agent. Empty means no cases.',
    'Its format is in [EVALS_YAML.md](' + (customer ? '../' : '') + 'EVALS_YAML.md); the schema is ' + code('src/lib/evals/case-schema.ts') + '.',
    '',
    '## Versioning',
    '',
    'Each saved version records the schema version it was saved under, ' + code('ORG_CONFIG_SCHEMA_VERSION') + ' (currently ' + ORG_CONFIG_SCHEMA_VERSION + ').',
    'Adding an optional field needs no bump. Renaming, moving or reinterpreting a field needs a bump plus a forward migration in ' + code('src/lib/org-config/migrations.ts') + ', which rewrites versions saved under an older schema when they are read.',
    'Saving is strict, reading is tolerant: reading a stored version drops keys this build doesn\'t know, since a newer build may have saved it, and validates each section on its own.',
    '',
  ].join('\n');
}

if (isMain) {
  for (const [variant, outFile] of Object.entries(outFiles)) {
    const next = renderOrgConfigDocs({ customer: variant === 'customer' });
    const name = relative(root, outFile);
    if (process.argv.includes('--check')) {
      let current = '';
      try {
        current = readFileSync(outFile, 'utf8');
      } catch {}
      if (current !== next) {
        console.error(`${name} is stale — run: node scripts/gen-org-config-docs.mjs`);
        process.exit(1);
      }
      console.log(`${name} is up to date`);
    } else {
      mkdirSync(dirname(outFile), { recursive: true });
      writeFileSync(outFile, next);
      console.log(`Wrote ${name}`);
    }
  }
}
