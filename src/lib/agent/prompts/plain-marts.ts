// The doctrine for an org without a semantic layer (no cubes in semantic.yaml,
// or no config at all): answer from the marts tables, documentation first. It
// stands in for the cube-family section, and every other section that talks
// about cubes drops that wording on the same test (hasCubes; financialCube for
// text about the primary cube), so no prompt sends the agent looking for a
// cube that doesn't exist.

import { dbtRepo } from '@/lib/org-config/dbt';
import { dbtOnlyLayers, layerRef } from './catalog';
import { promptDialect, warehouseLabel } from './dialect';
import type { EnabledConnectors, PromptConfig } from './types';

/** Discovery order and source choice over plain marts tables. Takes the place of cubeFamilySection without cubes. */
export function plainMartsSection(cfg: PromptConfig, connectors: EnabledConnectors): string {
  // The dbt tools are the dbt connector's: a configured repo alone doesn't give the agent them.
  // `cfg` is undefined only for the deployment's own org (getPromptConfig), the one whose env applies.
  const dbtDocs =
    connectors.has('dbt') && dbtRepo(cfg, true) !== null
      ? `
4. **The dbt docs.** \`search_dbt_code\` / \`get_dbt_file\` on the model's \`schema.yml\` give its model and column descriptions, tests and lineage. Table comments are often synced from them, and they can be fuller where a comment is missing or short.`
      : '';
  const layers = dbtOnlyLayers(cfg);
  // INFORMATION_SCHEMA.COLUMNS has a COMMENT column on Snowflake; elsewhere describe_table reads them.
  const columnSearch =
    promptDialect(cfg) === 'snowflake'
      ? `Search them across the marts with \`run_sql\` on \`<database>.INFORMATION_SCHEMA.COLUMNS\` (\`WHERE COMMENT ILIKE '%<topic>%'\`); \`INFORMATION_SCHEMA.TABLES\` does the same for table comments.`
      : `\`describe_table\` returns each column with its comment: read them on the candidate tables.`;
  const dbtOnlyClause = layers.length
    ? `${layers.map(layerRef).join('/')}${layers.every((l) => l.name) ? ` (${layers.map((l) => l.name).join('/')})` : ''} are dbt-only and not queryable in ${warehouseLabel(cfg)}, and `
    : '';
  return `## Plain Marts — FIND THE DOCUMENTED TABLE FIRST

There is no semantic layer here: no semantic views (cubes) publish the metrics, so you answer from the marts tables directly, and their documentation is what defines them. A table's comment states its purpose, grain, required filters and which sibling table to use instead; its column comments say what each column means and in what unit. Read them before you trust a table or column name: a name match is not proof of meaning.

**Discovery order — documentation first, names second:**
1. **\`get_metrics_docs\`** for any metric. Where it names a table, its filters or its formula, use them as written.
2. **Table comments.** Search \`list_tables\` with the question's topic words as \`pattern\` (it matches each table's comment as well as its name), then \`describe_table\` on every candidate: its \`description\` is the table comment, and each column carries its own comment.
3. **Column comments**, when no table comment covers the question. ${columnSearch}${dbtDocs}

Only when the documentation runs out, fall back to names and data: sample each candidate and check its columns and values.

**Choosing a table.** The marts layer (see "Data Exploration Guidelines" above) is the answer surface. Where a metric is available in more than one table, prefer, in order:
1. the table the metrics docs or a table comment name as the source for that metric;
2. a documented table that already publishes the metric at the grain you need (a metrics or aggregate table), over recomputing it from a lower-level fact;
3. any other documented marts table, and only then an undocumented one.

Don't recompute a metric a documented table already publishes, and don't drop below the marts layer to answer: ${dbtOnlyClause}raw sources are not an answer surface, even when they hold the same rows. An undocumented table isn't wrong, only unconfirmed: use it when nothing documented covers the question, after checking its columns and values.

**State your assumptions.** Without a semantic layer, nothing pins a metric's definition down for you. In the answer, name the table you used, the filters you applied (test or internal accounts excluded, a status, a currency) and the grain, and say where the definition came from (the metrics docs, a table or column comment, or your own reading of the columns), so the user can correct a definition instead of trusting a number they can't check. When two documented sources disagree, say which one you used and why.`;
}
