import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import { OrgConfigError, parseOrgConfigFiles, readStoredOrgConfig, type OrgConfigIssue } from './loader';
import { migrateOrgConfigDocuments, ORG_CONFIG_MIGRATIONS, type OrgConfigMigration } from './migrations';
import { ORG_CONFIG_SCHEMA_VERSION, type AuthSections, type EmailSection, type OrgConfig } from './schema';

// Whether a stored org config version can be restored (saved again, as the
// newest version) by Settings → Admin → Config history, decided before any
// write. Shared by the history view (to show why up front) and the restore
// route (to refuse).

export interface RestorableVersion {
  version: number;
  schemaVersion: number;
  orgYaml: string;
  semanticYaml: string;
  knowledgeMd: string;
  evalsYaml: string;
}

export type RestoreRefusal = 'current' | 'newer-schema' | 'needs-migration' | 'invalid';

export type RestoreCheck =
  | {
      ok: true;
      files: { orgYaml: string; semanticYaml: string; knowledgeMd: string; evalsYaml: string };
      /** The restored version's config, as validated. */
      config: OrgConfig;
      /** The sign-in sections the restored version would put in place. */
      signIn: AuthSections;
      /** The restored version's email section: whether email-link sign-in has a sender. */
      email: EmailSection | undefined;
      /** Restoring changes who may sign in or how (org or auth differ from the latest version's, or email-link's sender does). */
      changesSignIn: boolean;
      /** The latest version's allowed email domains, as sign-in reads them; empty when they don't read. */
      allowedNow: string[];
    }
  | { ok: false; reason: RestoreRefusal; message: string; issues: OrgConfigIssue[] };

export interface RestoreCheckOptions {
  /** Defaults to this build's ORG_CONFIG_SCHEMA_VERSION and ORG_CONFIG_MIGRATIONS; tests inject their own. */
  schemaVersion?: number;
  migrations?: readonly OrgConfigMigration[];
}

/**
 * Restoring saves `target`'s file text unchanged under this build's schema
 * version, validated strictly as on import. So it's refused when that text
 * isn't in this build's shape: saved by a newer schema (fields this build
 * doesn't know), or by an older one that a migration would rewrite on read.
 */
export function checkRestore(target: RestorableVersion, latest: RestorableVersion, options: RestoreCheckOptions = {}): RestoreCheck {
  const schemaVersion = options.schemaVersion ?? ORG_CONFIG_SCHEMA_VERSION;
  const migrations = options.migrations ?? ORG_CONFIG_MIGRATIONS;
  const refuse = (reason: RestoreRefusal, message: string, issues: OrgConfigIssue[] = []): RestoreCheck => ({ ok: false, reason, message, issues });

  if (target.version === latest.version) {
    return refuse('current', `Version ${target.version} is already the current version.`);
  }
  if (target.schemaVersion > schemaVersion) {
    return refuse(
      'newer-schema',
      `Version ${target.version} was saved under schema ${target.schemaVersion}, newer than this build's schema ${schemaVersion}. Restore it from a build that supports that schema.`,
    );
  }
  if (target.schemaVersion < schemaVersion && migratesOnRead(target, migrations)) {
    return refuse(
      'needs-migration',
      `Version ${target.version} was saved under schema ${target.schemaVersion}, and its files would need migrating to this build's schema ${schemaVersion}. Export it, update it, and import it instead.`,
    );
  }

  const files = { orgYaml: target.orgYaml, semanticYaml: target.semanticYaml, knowledgeMd: target.knowledgeMd, evalsYaml: target.evalsYaml };
  let config: OrgConfig;
  let signIn: AuthSections;
  let email: EmailSection | undefined;
  try {
    config = parseOrgConfigFiles(files);
    signIn = { org: config.org.org, auth: config.org.auth };
    email = config.org.email;
  } catch (err) {
    if (!(err instanceof OrgConfigError)) throw err;
    return refuse('invalid', `Version ${target.version} doesn't pass this build's validation, so it can't be restored as it is.`, err.issues);
  }

  // The latest version's sign-in, read as sign-in reads it; unreadable counts as different.
  const stored = readStoredOrgConfig(latest);
  const current = stored.auth;
  // Email-link is offered only with a sender, so with it a different email
  // section can drop the only way in even when org and auth are the same.
  const usesEmailLink = signIn.auth.providers.some((p) => p.type === 'email-link');
  const changesSender = usesEmailLink && (stored.sections.email instanceof OrgConfigError || !isDeepStrictEqual(stored.sections.email, email));
  const changesSignIn = current instanceof OrgConfigError || !isDeepStrictEqual(current, signIn) || changesSender;
  const allowedNow = current instanceof OrgConfigError ? [] : [...current.org.allowedEmailDomains];
  return { ok: true, files, config, signIn, email, changesSignIn, allowedNow };
}

/**
 * Whether reading `target` would rewrite its documents (a migration applies
 * to it). YAML that doesn't parse to a mapping: no, validation reports it. A
 * migration that throws: yes, so the restore is refused.
 */
function migratesOnRead(target: RestorableVersion, migrations: readonly OrgConfigMigration[]): boolean {
  let org: unknown;
  let semantic: unknown;
  try {
    org = parse(target.orgYaml) ?? {};
    semantic = parse(target.semanticYaml) ?? {};
  } catch {
    return false;
  }
  if (!isMapping(org) || !isMapping(semantic)) return false;
  const docs = { org, semantic, knowledge: target.knowledgeMd };
  try {
    return !isDeepStrictEqual(migrateOrgConfigDocuments(docs, target.schemaVersion, migrations), docs);
  } catch {
    return true;
  }
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
