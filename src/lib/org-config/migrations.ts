// Forward migrations of stored config files, applied on read (see
// readStoredOrgConfig in ./loader.ts): a version saved under an older schema is
// rewritten into the current shape before it is validated, so renaming or
// moving a field doesn't break versions already in the database.

/** A stored version's files: org.yaml and semantic.yaml as parsed YAML (not yet validated), knowledge.md as text. */
export interface OrgConfigDocuments {
  org: Record<string, unknown>;
  semantic: Record<string, unknown>;
  knowledge: string;
}

/** Rewrites documents of schema version N into version N + 1. Pure: returns new objects, never mutates its input. */
export type OrgConfigMigration = (docs: OrgConfigDocuments) => OrgConfigDocuments;

/**
 * In order: entry i takes schema version i + 1 to i + 2, so there is exactly one
 * per bump of ORG_CONFIG_SCHEMA_VERSION (migrations.test.ts checks this).
 */
export const ORG_CONFIG_MIGRATIONS: readonly OrgConfigMigration[] = [];

/**
 * Applies the migrations from `fromVersion` up to the newest they produce
 * (ORG_CONFIG_SCHEMA_VERSION for the real list). Documents at or past it,
 * including ones saved by a newer build, are returned as they are.
 */
export function migrateOrgConfigDocuments(
  docs: OrgConfigDocuments,
  fromVersion: number,
  migrations: readonly OrgConfigMigration[] = ORG_CONFIG_MIGRATIONS,
): OrgConfigDocuments {
  let migrated = docs;
  for (let version = Math.max(1, fromVersion); version <= migrations.length; version++) {
    migrated = migrations[version - 1](migrated);
  }
  return migrated;
}
