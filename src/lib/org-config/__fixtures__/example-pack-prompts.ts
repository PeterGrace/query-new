import type { PackConnectorPrompts } from '@/lib/agent/prompts/pack-connectors';
import type { ConnectorType } from '@/lib/agent/connectors/types';

// The prompt text of the neutral pack connector in ./example-pack-connectors.ts:
// vi.mock('@org-pack/connector-prompts', () => import('…/__fixtures__/example-pack-prompts')).
// A piece for every place a pack connector's text can render, so a golden prompt
// shows where each one lands.

const exampleDb: PackConnectorPrompts = {
  chatTool: '- **query_example_db**: Read-only SQL against the example database (example pack connector).',
  sourceSection: `### Example DB (example pack connector)

Use \`query_example_db\` for questions about the example database's tables.`,
  dashboardFirstStep: (warehouse) => `0. **Route to the right source FIRST** — example-database questions use \`query_example_db\`, not ${warehouse}.`,
  dashboardRouting: (warehouse) => `- **Example database tables** → \`query_example_db\`. This data does NOT live in ${warehouse}.`,
  dashboardDataSource: '- **query_example_db** — rows from the example database.',
  dashboardTool: '- **query_example_db**: example database rows',
  dashboardKpiRowLimit: ' — e.g. `LIMIT 1000` in the `query_example_db` SQL',
  dashboardKpiExample: `\`\`\`
add_dashboard_widget({
  type: "kpi", title: "Example rows",
  config: { label: "Example rows", format: "number", metric: { aggregation: "count" } },
  data_source: { kind: "tool", tool: "query_example_db", args: { sql: "SELECT id FROM example LIMIT 1000" } }
})
\`\`\``,
  dashboardChartExample: `\`\`\`
add_dashboard_widget({
  type: "chart", title: "Example rows by day", config: {...},
  data_source: { kind: "tool", tool: "query_example_db", args: { sql: "SELECT day, n FROM example_daily" } }
})
\`\`\``,
  toolSourceExample: 'the example database',
  dashboardAfter: 'mintlify',
};

export const PACK_CONNECTOR_PROMPTS: { readonly [K in ConnectorType]?: PackConnectorPrompts } = { ['example-db' as ConnectorType]: exampleDb };
