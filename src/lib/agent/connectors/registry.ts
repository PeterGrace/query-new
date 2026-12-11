import type Anthropic from '@anthropic-ai/sdk';
import { ANALYSIS_CONNECTORS, analysisTools } from './analysis';
import { dashboardConnector } from './dashboard';
import { certificationConnector } from './certification';
import { workflowBuilderConnector } from './workflow-builder';
import {
  BUILDER_SURFACE,
  CERTIFICATION_FIX_SURFACE,
  CERTIFICATION_REVIEW_SURFACE,
  DASHBOARD_SURFACE,
  MONITOR_SURFACE,
  PAPER_SURFACE_PAPER_TOOLS,
  type SurfaceEntry,
} from './surfaces';
import type { Connector, ConnectorType } from './types';

/** Every connector. */
export const CONNECTORS: readonly Connector[] = [
  ...ANALYSIS_CONNECTORS,
  dashboardConnector,
  certificationConnector,
  workflowBuilderConnector,
];

/** Every connector type: the full tool surface, before a run's org config gates it (setup.ts). */
export const ALL_CONNECTOR_TYPES: ReadonlySet<ConnectorType> = new Set(CONNECTORS.map((c) => c.type));

const BY_TYPE = new Map(CONNECTORS.map((c) => [c.type, c]));
const BY_TOOL = new Map(CONNECTORS.flatMap((c) => c.tools.map((t) => [t.name, c] as const)));

export function getConnector(type: ConnectorType): Connector {
  const connector = BY_TYPE.get(type);
  if (!connector) throw new Error(`Unknown connector: ${type}`);
  return connector;
}

/** The connector that runs `toolName`, if any. */
export function connectorForTool(toolName: string): Connector | undefined {
  return BY_TOOL.get(toolName) ?? CONNECTORS.find((c) => c.ownsTool?.(toolName));
}

/** Tools zidane may run side by side; also the only tools sub-agents get. */
export function concurrencySafeToolNames(): string[] {
  return CONNECTORS.flatMap((c) => c.concurrencySafe ?? []);
}

// Each list keeps only the `enabled` connectors' tools (setup.ts decides which).
function toolsFor(surface: readonly SurfaceEntry[], enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return surface.flatMap((entry) => {
    if (typeof entry === 'string') return enabled.has(entry) ? getConnector(entry).tools : [];
    if (!enabled.has(entry.connector)) return [];
    return getConnector(entry.connector).tools.filter((t) => entry.only.includes(t.name));
  });
}

/** Chat (and saved workflows, filtered by their allowed_tools). */
export function chatTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return analysisTools(enabled);
}

/** A paper's own chat: chat's tools with every paper tool. */
export function paperChatTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return analysisTools(enabled, PAPER_SURFACE_PAPER_TOOLS);
}

export function dashboardTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return toolsFor(DASHBOARD_SURFACE, enabled);
}

export function certificationFixTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return toolsFor(CERTIFICATION_FIX_SURFACE, enabled);
}

export function certificationReviewTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return toolsFor(CERTIFICATION_REVIEW_SURFACE, enabled);
}

export function monitorTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return toolsFor(MONITOR_SURFACE, enabled);
}

export function builderTools(enabled: ReadonlySet<ConnectorType>): Anthropic.Tool[] {
  return toolsFor(BUILDER_SURFACE, enabled);
}
