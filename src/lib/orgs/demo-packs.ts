import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { normalizeEmail } from '@/lib/auth/validation';
import { parseOrgConfigFiles, type OrgConfigFiles } from '@/lib/org-config/loader';
import { isPackName, readOrgConfigPack, resolvePackLocation } from '@/lib/org-config/pack';
import { isDeniedEnvSecretName } from '@/lib/org-config/schema';
import { orgSecretNameError } from '@/lib/org-config/secret-names';
import { ORG_SLUG_PATTERN, RESERVED_SLUGS } from './slug';

// Server-only: the demo orgs a multi-tenant deployment hosts from packs
// (DEMO_ORG_PACKS=acme), each a tenant org beside the deployment's own, created
// and kept up to date at start by ./demo-orgs.ts. packs/<name>/demo/ holds:
//   demo.yaml   the org's URL slug, and which deployment env var fills each of
//               its secrets
//   roles.yaml  its first owners (and admins), in the format of packs/<name>/roles.yaml
//   org.yaml    its org.yaml, in place of the pack's: a tenant org reads no env
// Its semantic.yaml, knowledge.md and evals.yaml are the pack's own. Bare pack
// names only, unlike ORG_CONFIG_PACK: the files come from the packs directory
// the deployment sets (QN_PACKS_DIR, default packs/ in the image).

export const DEMO_DIR = 'demo';

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const DemoFileSchema = z.strictObject({
  slug: z
    .string()
    .regex(ORG_SLUG_PATTERN, 'lowercase letters, digits and dashes, up to 63 characters')
    .refine((slug) => !RESERVED_SLUGS.has(slug), 'is reserved'),
  /** Org secret name → the deployment env var copied into it. */
  secrets: z.record(z.string(), z.string().regex(ENV_NAME, 'an environment variable name')).default({}),
});

const DemoRolesSchema = z.strictObject({
  owners: z.array(z.email()).min(1, 'name at least one owner'),
  admins: z.array(z.email()).default([]),
});

export interface DemoSecret {
  /** The org secret, as org.yaml's `secret:` refs name it. */
  name: string;
  /** The deployment env var its value comes from. */
  env: string;
}

export interface DemoPack {
  pack: string;
  /** How logs and version notes name it: "packs/acme/demo". */
  label: string;
  slug: string;
  /** org.displayName: the org's name when it is created. */
  name: string;
  /** Normalized; an email in both lists is an owner. */
  owners: string[];
  admins: string[];
  secrets: DemoSecret[];
  files: OrgConfigFiles;
}

/** The pack names in DEMO_ORG_PACKS (comma-separated), de-duplicated. Throws on anything but a bare name. */
export function declaredDemoPacks(spec: string | undefined): string[] {
  const names = [...new Set((spec ?? '').split(',').map((name) => name.trim()).filter(Boolean))];
  const bad = names.filter((name) => !isPackName(name));
  if (bad.length > 0) throw new Error(`DEMO_ORG_PACKS: ${bad.map((name) => `"${name}"`).join(', ')} is not a pack name under the packs directory`);
  return names;
}

function readYaml<T>(file: string, label: string, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(parse(readFileSync(file, 'utf8')) ?? {});
  if (!parsed.success) throw new Error(`${label} is invalid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** <packs dir>/<pack>/demo, read and validated. Throws naming the file at fault. */
export function readDemoPack(pack: string, cwd = process.cwd(), env: Record<string, string | undefined> = process.env): DemoPack {
  const { dir, label: packLabel } = resolvePackLocation(pack, cwd, env);
  const demoDir = path.join(dir, DEMO_DIR);
  const label = `${packLabel}/${DEMO_DIR}`;

  const demo = readYaml(path.join(demoDir, 'demo.yaml'), `${label}/demo.yaml`, DemoFileSchema);
  const secrets = Object.entries(demo.secrets).map(([name, env]) => ({ name, env }));
  for (const { name, env } of secrets) {
    const nameError = orgSecretNameError(name);
    if (nameError) throw new Error(`${label}/demo.yaml: secret ${name}: ${nameError}`);
    // An org's admins choose where its secrets are sent (llm.baseUrl), so a
    // deploy-level secret must never be copied into one.
    if (isDeniedEnvSecretName(env)) throw new Error(`${label}/demo.yaml: secret ${name}: ${env} is a deploy-level secret and can't be copied into an org`);
  }

  const roles = readYaml(path.join(demoDir, 'roles.yaml'), `${label}/roles.yaml`, DemoRolesSchema);
  const owners = [...new Set(roles.owners.map(normalizeEmail))];
  const admins = [...new Set(roles.admins.map(normalizeEmail))].filter((email) => !owners.includes(email));

  const files: OrgConfigFiles = { ...readOrgConfigPack(dir), orgYaml: readFileSync(path.join(demoDir, 'org.yaml'), 'utf8') };
  const name = parseOrgConfigFiles(files).org.org.displayName?.trim();
  if (!name) throw new Error(`${label}/org.yaml: org.displayName names the org and is required`);

  return { pack, label, slug: demo.slug, name, owners, admins, secrets, files };
}

// Per pack directory, failures included: the files only change with a deploy.
const slugCache = new Map<string, string | Error>();

/**
 * The slugs of the demo orgs DEMO_ORG_PACKS declares, which nobody may create
 * an org on (./create.ts). Read per call, like MULTI_TENANT; a pack that can't
 * be read reserves nothing (its bootstrap logs why).
 */
export function demoOrgSlugs(env: Record<string, string | undefined> = process.env, cwd = process.cwd()): Set<string> {
  let packs: string[];
  try {
    packs = declaredDemoPacks(env.DEMO_ORG_PACKS);
  } catch {
    return new Set();
  }
  const slugs = new Set<string>();
  for (const pack of packs) {
    const key = resolvePackLocation(pack, cwd, env).dir;
    let slug = slugCache.get(key);
    if (slug === undefined) {
      try {
        slug = readDemoPack(pack, cwd, env).slug;
      } catch (err) {
        slug = err instanceof Error ? err : new Error(String(err));
      }
      slugCache.set(key, slug);
    }
    if (typeof slug === 'string') slugs.add(slug);
  }
  return slugs;
}
