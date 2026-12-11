import type { z } from 'zod';
import type { ConnectorDescription } from '@/components/settings/connector-descriptions';
import type { WidgetLintFinding } from '@/lib/dashboards/widget-lint';
import type { IntegrationSchemaKit } from '@/lib/org-config/schema';
import type { WidgetDataSource } from '@/types';
import type { Connector, ConnectorType } from './types';

/**
 * One connector an org pack ships (packs/<org>/connectors, exported as
 * PACK_CONNECTORS from its index.ts) and the built-in connector it follows in
 * ANALYSIS_CONNECTORS (analysis.ts), which keeps the order chat sends tools in.
 */
export interface PackConnector {
  connector: Connector;
  after: ConnectorType;
}

/**
 * What the rest of the app needs to know of an org pack's connectors
 * (#org-pack/connector-config: <pack>/connectors/config.ts, exported as
 * PACK_CONNECTOR_CONFIG). Data and pure functions with no runtime imports:
 * org-config/schema.ts loads it, under plain Node too, and so does the browser.
 * A pack declares its connector types and what its integrations parse to by
 * augmenting PackConnectorTypes (connectors/types.ts) and
 * PackIntegrationSettings (org-config/schema.ts).
 */
export interface PackConnectorConfig {
  /** Its org.yaml integrations, by key, in the order they follow the built-in ones. */
  integrations: Readonly<Record<string, PackIntegration>>;
  /** Its connectors on the dashboard surface (surfaces.ts), each right after the built-in entry for `after`. */
  dashboardSurface: readonly { connector: ConnectorType; after: ConnectorType }[];
  /** Widget lint findings for a widget backed by one of its tools (widget-lint.ts). */
  lintToolSource?(ds: Extract<WidgetDataSource, { kind: 'tool' }>, widgetType: string, config: Record<string, unknown>): WidgetLintFinding[];
}

/** One org.yaml integration a pack adds (integrations.<key>). */
export interface PackIntegration {
  /** Its settings' schema, built from the kit, since the pack's config module imports nothing. */
  schema(kit: IntegrationSchemaKit): z.ZodObject;
  /** Its line in docs/ORG_CONFIG.md. The customer copy Settings serves leaves pack integrations out. */
  docs: string;
  /** Its card on Settings → Admin → Connectors. */
  description: ConnectorDescription;
  /** The setup steps on that card (connector-setup-steps.ts). */
  setupSteps: readonly string[];
  /**
   * A field whose secret holds a URL the connector connects to, checked against
   * the org's host policy on save (outbound-hosts.ts): an http(s) URL, or a
   * Postgres connection string.
   */
  secretUrl?: { field: string; host: 'url' | 'postgres' };
  /**
   * For a rule its schema gained after versions were stored without it: why a
   * stored `settings` breaking it is turned off on read rather than failing the
   * whole integrations section, or undefined to leave them to the schema
   * (loader.ts). Saving stays strict.
   */
  offOnRead?(settings: Record<string, unknown>, kit: IntegrationSchemaKit): string | undefined;
}
