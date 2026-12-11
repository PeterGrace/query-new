import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

// The SQL the public packs ship for the agent to run, as a corpus for the
// read-only guards: every referenceQueries entry of their semantic.yaml, every
// catalog.joinExamples entry of their org.yaml, and Acme's warehouse check
// (packs/acme/warehouse/verify.sql, its one SELECT). The guards must let all of
// it through.

const PACK_DIRS = ['packs/acme', 'src/lib/org-config/__fixtures__/packs/example'];

const read = (file: string) => readFileSync(path.join(process.cwd(), file), 'utf8');

export function packReferenceSql(): string[] {
  const sql: string[] = [];
  for (const dir of PACK_DIRS) {
    const semantic = parse(read(`${dir}/semantic.yaml`)) as { referenceQueries?: { sql: string }[] };
    const org = parse(read(`${dir}/org.yaml`)) as { catalog?: { joinExamples?: { sql: string }[] } };
    sql.push(...(semantic.referenceQueries ?? []).map((q) => q.sql), ...(org.catalog?.joinExamples ?? []).map((j) => j.sql));
  }
  const verify = read('packs/acme/warehouse/verify.sql');
  sql.push(verify.slice(verify.indexOf('SELECT CHECK_NAME')).trim());
  return sql;
}
