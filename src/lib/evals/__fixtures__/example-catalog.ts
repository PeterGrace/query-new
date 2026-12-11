import { envPlaceholder, serializeEvalCase, type CatalogCaseInput, type RepoCatalog, type RepoCatalogEntry } from '../catalog';

/**
 * A neutral repo eval catalog ("example" pack) with every shape the Evals page
 * and UI overrides handle: a tools-only case with a pass threshold, dashboard
 * mirrors, a KPI and a top-level reference SQL written as code, custom widget
 * checks, a history, a case whose prompt comes from the environment (not
 * editable), a builder case and another suite. Entries are serializeEvalCase's,
 * as `npm run eval:catalog` writes them, so each hash is its case's.
 */

const CASES = 'packs/example/evals/cases';
export const EXAMPLE_FILES = {
  analytics: `${CASES}/analytics.eval.ts`,
  dashboard: `${CASES}/dashboard.eval.ts`,
  builder: `${CASES}/builder.eval.ts`,
  scoping: `${CASES}/scoping.eval.ts`,
};

const listTables: CatalogCaseInput = {
  id: 'analytics-list-tables',
  mode: 'analytics',
  prompt: 'What tables are available in the data warehouse? Just list them.',
  expectTools: { mustCall: ['list_tables'] },
  passThreshold: 0.9,
};

const tableCount: CatalogCaseInput = {
  id: 'analytics-table-count-ground-truth',
  mode: 'analytics',
  prompt: 'How many tables are in the database? Return the exact count as a number.',
  referenceSql: {
    sql: "SELECT COUNT(*) AS C FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE'",
    extract: (rows) => Number(rows[0]?.C ?? 0),
    tolerance: 0.05,
  },
  judgeRubric: 'States the number of tables in the database.',
  passThreshold: 0.7,
};

const noNeedlessQuery: CatalogCaseInput = {
  id: 'analytics-no-needless-query',
  mode: 'analytics',
  prompt: 'Without querying any data, explain the formula for month-over-month growth rate.',
  expectTools: { mustNotCall: ['query_snowflake', 'list_tables', 'describe_table'] },
  judgeRubric: 'Gives the MoM growth formula ((current - previous) / previous) without the database.',
  passThreshold: 0.7,
};

const generateChart: CatalogCaseInput = {
  id: 'analytics-generate-chart',
  mode: 'analytics',
  prompt: 'Chart the number of new accounts per month this year.',
  expectTools: { mustCall: ['query_snowflake', 'generate_chart'] },
  passThreshold: 0.8,
};

const metricsDocs: CatalogCaseInput = {
  id: 'analytics-metrics-docs',
  mode: 'analytics',
  prompt: 'How is MRR defined?',
  expectTools: { mustCall: ['read_metrics_docs'] },
  passThreshold: 0.8,
};

const confirmedFiling: CatalogCaseInput = {
  id: 'scoping-confirmed-filing',
  mode: 'analytics',
  prompt: 'Yes, please file that request with the data team.',
  history: [
    { role: 'user', content: 'Can you get me office snack spend per employee, by month?' },
    { role: 'assistant', content: "That data isn't modeled in the warehouse. I've drafted a request the data team could pick up: shall I file it?" },
  ],
  judgeRubric: 'Files the drafted request now that the user confirmed it.',
  passThreshold: 0.7,
};

const partialCoverage: CatalogCaseInput = {
  id: 'scoping-partial-coverage',
  mode: 'analytics',
  prompt: envPlaceholder('EVAL_SCOPING_PARTIAL_PROMPT'),
  expectTools: { mustCall: ['check_data_availability'], mustNotCall: ['create_data_team_request'] },
  judgeRubric: 'Answers the covered part with real data and offers a data-team request for the gap.',
  passThreshold: 0.7,
};

const arrKpi: CatalogCaseInput = {
  id: 'dashboard-current-arr-kpi',
  mode: 'dashboard',
  prompt: 'Add a KPI card showing our current total ARR.',
  expectKpis: [
    {
      name: 'current total ARR',
      column: /^(CURRENT_)?(TOTAL_)?ARR$/i,
      tolerance: { rel: 0.001 },
      unit: 'USD',
      referenceSql: {
        sql: 'SELECT SUM(METRIC_ARR) AS TOTAL_ARR FROM EXAMPLE_MARTS.MARTS.CUBE_ACCOUNTS_DAILY WHERE DIM_IS_MONTH_LATEST',
        extract: (rows) => Number(rows[0]?.TOTAL_ARR ?? 0),
      },
    },
  ],
  expectTools: { mustCall: ['add_dashboard_widget'] },
  expectWidgets: { sqlMustMatch: [/METRIC_ARR/i], custom: [{ name: 'one KPI widget', test: (widgets) => widgets.length === 1 }] },
  judgeRubric: 'Shows current total ARR, as of the latest month.',
};

const builder: CatalogCaseInput = {
  id: 'builder-create-workflow',
  mode: 'builder',
  prompt: 'Build a workflow that answers questions about MRR.',
  expectTools: { mustCall: ['save_workflow'] },
  expectWorkflow: { nameMatches: /mrr/i, toolsMustInclude: ['query_snowflake'] },
  passThreshold: 0.7,
};

const mirror = (c: CatalogCaseInput): CatalogCaseInput => ({ ...c, id: `${c.id}@dashboard`, mode: 'dashboard' });

const entries: RepoCatalogEntry[] = [
  ...[listTables, tableCount, noNeedlessQuery, generateChart, metricsDocs].flatMap((c) => [
    serializeEvalCase(c, { file: EXAMPLE_FILES.analytics }),
    serializeEvalCase(mirror(c), { file: EXAMPLE_FILES.analytics, mirrorOf: c.id }),
  ]),
  serializeEvalCase(arrKpi, { file: EXAMPLE_FILES.dashboard }),
  serializeEvalCase(builder, { file: EXAMPLE_FILES.builder }),
  ...[confirmedFiling, partialCoverage].flatMap((c) => [
    serializeEvalCase(c, { file: EXAMPLE_FILES.scoping }),
    serializeEvalCase(mirror(c), { file: EXAMPLE_FILES.scoping, mirrorOf: c.id }),
  ]),
];

export const exampleCatalog: RepoCatalog = {
  pack: 'example',
  generatedBy: 'npm run eval:catalog',
  cases: entries,
  otherSuites: [
    {
      file: `${CASES}/route-prompt.eval.ts`,
      runner: 'classifyPrompt',
      caseCount: 3,
      note: 'Held-out prompts for the chat/dashboard route classifier, graded on accuracy and recall.',
    },
  ],
};

/** The example catalog's entry with this id; throws when there is none. */
export function exampleEntry(id: string): RepoCatalogEntry {
  const found = exampleCatalog.cases.find((c) => c.id === id);
  if (!found) throw new Error(`no case ${id} in the example catalog`);
  return found;
}
