import type Anthropic from '@anthropic-ai/sdk';
import { snowflakeConnector } from './snowflake';
import { chartsConnector } from './charts';
import { pythonConnector } from './python';
import { dbtConnector } from './dbt';
import { dbtLineageConnector } from './dbt-lineage';
import { githubConnector } from './github';
import { researchConnector } from './research';
import { webConnector } from './web';
import { frontConnector } from './front';
import { mintlifyConnector } from './mintlify';
import { linearConnector } from './linear';
import { dataRequestsConnector } from './data-requests';
import { sentryConnector } from './sentry';
import { incidentIoConnector } from './incident-io';
import { stripeConnector } from './stripe';
import { scopingConnector } from './scoping';
import { paperConnector } from './paper';
import { boltConnector } from './bolt';
import { mcpConnector } from './mcp';
// The build's org pack connectors (connector-pack.mjs), on only where its config enables them (setup.ts).
import { PACK_CONNECTORS } from '@org-pack/connectors';
import { CHAT_PAPER_TOOLS, PAPER_SURFACE_PAPER_TOOLS } from './surfaces';
import { CHAT_ONLY_PAPER_TOOLS } from '../tools/paper';
import type { Connector, ConnectorType } from './types';

const BUILT_IN_ANALYSIS_CONNECTORS: readonly Connector[] = [
  snowflakeConnector,
  chartsConnector,
  pythonConnector,
  dbtConnector,
  dbtLineageConnector,
  githubConnector,
  researchConnector,
  webConnector,
  frontConnector,
  mintlifyConnector,
  linearConnector,
  dataRequestsConnector,
  sentryConnector,
  incidentIoConnector,
  stripeConnector,
  scopingConnector,
  paperConnector,
  boltConnector,
  mcpConnector,
];

for (const { connector, after } of PACK_CONNECTORS) {
  if (!BUILT_IN_ANALYSIS_CONNECTORS.some((c) => c.type === after)) {
    throw new Error(`Pack connector ${connector.type} follows ${after}, which is not an analysis connector`);
  }
}

/**
 * The analysis connectors, in the order chat sends their tools: the built-in
 * ones, each followed by the pack connectors placed after it. Chat gets all
 * of them, a workflow may enable any of their tools, and dashboard data
 * sources come from here.
 *
 * A separate module from registry.ts so the import graph stays acyclic: the
 * dashboard tools load the data-source list at import time, so these
 * connectors must not import the dashboard, certification or builder tools.
 */
export const ANALYSIS_CONNECTORS: readonly Connector[] = BUILT_IN_ANALYSIS_CONNECTORS.flatMap((c) => [
  c,
  ...PACK_CONNECTORS.filter((p) => p.after === c.type).map((p) => p.connector),
]);

/**
 * The `enabled` connectors' analysis tools: the chat tool list, and what
 * list_available_tools offers workflows. Of the paper tools, chat's
 * (CHAT_PAPER_TOOLS), or every one for a paper's own chat, less the one only
 * a plain chat has (CHAT_ONLY_PAPER_TOOLS).
 */
export function analysisTools(
  enabled: ReadonlySet<ConnectorType>,
  paper: typeof CHAT_PAPER_TOOLS | typeof PAPER_SURFACE_PAPER_TOOLS = CHAT_PAPER_TOOLS,
): Anthropic.Tool[] {
  return ANALYSIS_CONNECTORS.filter((c) => enabled.has(c.type)).flatMap((c) =>
    c.type !== 'paper'
      ? c.tools
      : c.tools.filter((t) => (typeof paper === 'string' ? !CHAT_ONLY_PAPER_TOOLS.includes(t.name) : (paper.only as readonly string[]).includes(t.name))),
  );
}
