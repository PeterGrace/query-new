import type Anthropic from '@anthropic-ai/sdk';
import { connectorForTool } from './connectors/registry';

/**
 * `tools` without the SQL tools (the snowflake connector's), for a run with
 * no warehouse configured: an unconfigured feature is invisible. Interim:
 * the connector registry's per-connector gating (#354) should own this once
 * both have merged.
 */
export function withoutWarehouseTools(tools: Anthropic.Tool[]): Anthropic.Tool[] {
  return tools.filter((tool) => connectorForTool(tool.name)?.type !== 'snowflake');
}
