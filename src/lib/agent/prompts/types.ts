import type { OrgConfig } from '@/lib/org-config/schema';
import type { ConnectorType } from '../connectors/types';

/**
 * The connectors a run has (connectors/setup.ts). A prompt describes only
 * their tools: a connector that is off contributes no tool entry or section.
 */
export type EnabledConnectors = ReadonlySet<ConnectorType>;

/** The tool a prompt section should name when it tells the model to render a chart. */
export type ChartToolName = 'generate_chart' | 'add_dashboard_widget';

/**
 * The org config a prompt renders from (getPromptConfig): the saved config,
 * else the pack the deployment declares with ORG_CONFIG_PACK, else
 * `undefined`. `undefined` (local dev or evals with nothing saved and no
 * ORG_CONFIG_PACK) renders the generic text with no semantic layer or catalog:
 * no cubes, metrics, routing, marts database or joins (env for the dbt repo).
 * With catalog.answerSurface set, the default schema the prompts name is the
 * one catalog.ts resolves: from SNOWFLAKE_* env while no warehouse is saved,
 * for the deployment's own org only (promptCatalogScope).
 *
 * Only a value that has an env equivalent (today GITHUB_DBT_REPO, via dbtRepo)
 * may fall back to env on `undefined`; anything else a section reads from the
 * config is left out without it. This "no saved config" source is
 * transitional: GA plan 4.3–4.5 narrow and then retire it, after which evals
 * on a fresh database need their pack seeded.
 */
export type PromptConfig = OrgConfig | undefined;
