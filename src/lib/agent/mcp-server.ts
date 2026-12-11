import Anthropic from '@anthropic-ai/sdk';
import { buildAnthropicClient, getLlmProviderConfig } from './provider-config';
import {
  ALL_CONNECTOR_TYPES,
  builderTools,
  certificationFixTools,
  certificationReviewTools,
  chatTools,
  connectorForTool,
  dashboardTools,
  monitorTools,
  paperChatTools,
} from './connectors/registry';
import { withoutReadSecrets } from './connectors/secret-redaction';
import type { ConnectorContext, ConnectorType, ToolResult } from './connectors/types';
import { canonicalToolName } from './tool-names';

export type { ToolResult } from './connectors/types';

// Each run mode's tool list, generated from the connector registry
// (connectors/surfaces.ts says which connectors each mode gets, and why) and
// limited to the connectors the run's org config enables (connectors/setup.ts).

/** Every chat tool, with every connector on. */
export const staticTools = chatTools(ALL_CONNECTOR_TYPES);

export async function getAllTools(enabled: ReadonlySet<ConnectorType>): Promise<Anthropic.Tool[]> {
  return chatTools(enabled);
}

export function getPaperTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return paperChatTools(enabled);
}

export function getBuilderTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return builderTools(enabled);
}

export function getDashboardTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return dashboardTools(enabled);
}

export function getCertificationFixTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return certificationFixTools(enabled);
}

export function getCertificationReviewTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return certificationReviewTools(enabled);
}

export function getMonitorTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return monitorTools(enabled);
}

// Execute a tool call: the connector that owns the tool runs it. An old name
// (tool-names.ts) runs the tool it now names. Its error goes to the model
// and the run's record, without the secrets the tool read.
export async function executeTool(
  toolName: string,
  toolInput: Record<string, unknown>,
  ctx: ConnectorContext,
): Promise<ToolResult> {
  const name = canonicalToolName(toolName);
  const connector = connectorForTool(name);
  // A connector the org config leaves off is invisible, here as in the tool list.
  if (!connector || !ctx.connectors.enabled.has(connector.type)) return { type: 'error', error: `Unknown tool: ${toolName}` };
  try {
    return await withoutReadSecrets(() => connector.execute(name, toolInput, ctx));
  } catch (error) {
    return {
      type: 'error',
      error: error instanceof Error ? error.message : 'Tool execution failed',
    };
  }
}

// Create a streaming message with tools
export async function createAnalyticsClient(orgId: string) {
  return buildAnthropicClient(await getLlmProviderConfig(orgId));
}

// ~200k chars ≈ ~50k tokens — large enough for big result sets, small enough to stay under 1M limit
const MAX_TOOL_RESULT_CHARS = 200_000;

// Format a tool result for the model. Every character here is a token the model
// pays for on this call and, through the prompt cache, on every later call of
// the run, so text goes out as-is (JSON-escaping a markdown doc or SQL file only
// adds backslashes) and JSON goes out without indentation.
export function formatToolResult(result: ToolResult): string {
  switch (result.type) {
    case 'data': {
      const value = result.modelData ?? result.data;
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      if (text.length <= MAX_TOOL_RESULT_CHARS) return text;
      return text.slice(0, MAX_TOOL_RESULT_CHARS) +
        `\n\n[TRUNCATED: result was ${text.length.toLocaleString()} chars, showing first ${MAX_TOOL_RESULT_CHARS.toLocaleString()}. Use a more specific query, aggregate, or add LIMIT to reduce result size.]`;
    }
    case 'chart':
      return `Chart generated successfully: ${result.chart.type} chart with title "${result.chart.title || 'Untitled'}"`;
    case 'error':
      return `Error: ${result.error}`;
  }
}
