import { describe, expect, it } from 'vitest';
import { migrateOrgConfigDocuments, ORG_CONFIG_MIGRATIONS, type OrgConfigDocuments } from './migrations';
import { ORG_CONFIG_SCHEMA_VERSION } from './schema';

const docs: OrgConfigDocuments = { org: {}, semantic: {}, knowledge: '' };
const tag = (n: number) => (d: OrgConfigDocuments) => ({ ...d, knowledge: `${d.knowledge}${n}` });

describe('ORG_CONFIG_MIGRATIONS', () => {
  it('has exactly one migration per schema version bump', () => {
    expect(ORG_CONFIG_MIGRATIONS).toHaveLength(ORG_CONFIG_SCHEMA_VERSION - 1);
  });
});

describe('migrateOrgConfigDocuments', () => {
  const migrations = [tag(1), tag(2), tag(3)];

  it('applies the migrations from the stored version up, in order', () => {
    expect(migrateOrgConfigDocuments(docs, 1, migrations).knowledge).toBe('123');
    expect(migrateOrgConfigDocuments(docs, 2, migrations).knowledge).toBe('23');
  });

  it('leaves documents at, or newer than, the newest schema as they are', () => {
    expect(migrateOrgConfigDocuments(docs, 4, migrations)).toBe(docs);
    expect(migrateOrgConfigDocuments(docs, 9, migrations)).toBe(docs);
    expect(migrateOrgConfigDocuments(docs, 1)).toBe(docs);
  });
});
