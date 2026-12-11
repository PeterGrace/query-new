import type { AgentBehavior } from 'zidane';

/**
 * `only`: the agent reaches its tools through scripts. zidane's `codemode`
 * tool replaces the tool list on the wire and declares the tools in its
 * description, so one script can run several queries, chain them, and filter
 * results before anything enters the conversation.
 */
export type CodemodeMode = 'off' | 'only';

/**
 * Codemode for one run, the same for every user: on by default (`AGENT_CODEMODE`
 * unset or `1`), off only for `AGENT_CODEMODE=0`. The workflow builder uses it
 * too, but keeps its file writes as direct calls (see DIRECT_CALL_TOOLS).
 */
export function resolveCodemodeMode(input: { env?: string }): CodemodeMode {
  return input.env === '0' ? 'off' : 'only';
}

/**
 * Tools that stay direct calls in codemode: on the wire, and refused inside
 * scripts. The builder writes one app file per call so the user watches the
 * preview assemble file by file; a script would land them all at once, and
 * TSX inside a JavaScript string literal is easy to mis-escape.
 */
export const DIRECT_CALL_TOOLS: ReadonlySet<string> = new Set(['write_app_files']);

/**
 * zidane's `behavior.codemode` for a mode. The one place that maps the setting
 * to the SDK, so trying another shape (`'on'`, a different `inlineBudget`)
 * is a one-line change here.
 *
 * `'only'`: the tools scripts can call leave the request's tool list and are
 * declared in the `codemode` tool's description instead. Sub-agents inherit
 * the parent's behavior, so they run the same way over their read-only tools.
 */
export function codemodeBehavior(mode: CodemodeMode): AgentBehavior['codemode'] {
  return mode === 'only' ? { mode: 'only' } : undefined;
}

/**
 * Appended to the mode prompt (before the cache boundary) when codemode is on.
 * Says how the analysis tools behave inside scripts; zidane's own tool
 * description covers the sandbox itself.
 */
export const CODEMODE_PROMPT_SECTION = `### Tools run through scripts

You reach your tools through the \`codemode\` tool: write a short JavaScript script that calls \`tools.<name>(args)\`. Only what the script prints enters the conversation.
- The tool list in its description gives each tool's first sentence only. Before you first use a tool in a conversation, read its full description with \`await describeTool(name)\`: it holds the tool's rules.
- Run independent work together: \`await Promise.all([...])\` over queries, table descriptions, dbt lookups, or \`tools.spawn\` sub-agents.
- \`run_sql\` resolves to its full result, \`{ columns, rows, row_count, truncated? }\` with every row, so check, join or trim results in the script and print only what you need. Printing it as is (\`text(r)\`, \`return r\`) shows the compact text a direct call returns. Other tools resolve to that text.
- Let SQL do the aggregation. Use the script to combine results and to check them.
- Charts reach the user in the order \`generate_chart\` calls finish: await them one after another.
- A failed call throws with the tool's error text. Use \`Promise.allSettled\` when the other calls should still run.
- Write tools (dashboard and widget changes, memory writes, data requests) act for real: call them only after the reads they depend on succeeded.
- Give each script a short \`description\`.`;

/**
 * The builder's version of CODEMODE_PROMPT_SECTION: scripts for finding data
 * and saving queries, direct calls for writing files (see DIRECT_CALL_TOOLS).
 */
export const BUILDER_CODEMODE_PROMPT_SECTION = `### Tools run through scripts

You reach most tools through the \`codemode\` tool: write a short JavaScript script that calls \`tools.<name>(args)\`. Only what the script prints enters the conversation.
- The tool list in its description gives each tool's first sentence only. Before you first use a tool in a conversation, read its full description with \`await describeTool(name)\`: it holds the tool's rules.
- Find the data in one or two scripts: \`await Promise.all([...])\` over \`get_metrics_docs\`, \`list_tables\`, \`describe_table\` and small \`run_sql\` probes. \`run_sql\` resolves to \`{ columns, rows, row_count, truncated? }\`: check grain and value ranges in the script and print only what you need.
- Save the app's queries in one script, one \`save_app_query\` call per dataset. Print each result's columns and a sample row: the UI must use those exact column names.
- A failed call throws with the tool's error text. Save with \`Promise.allSettled\` so one failure doesn't stop the others, print each failure in full, then fix and re-save only those.
- \`list_available_tools\`, \`create_workflow\`, \`update_workflow\`, \`read_app_files\` and \`delete_app_query\` work from scripts too.
- **\`write_app_files\` is not available in scripts.** Call it directly, one file per call and one call per turn, in the order from step 5. The user watches each file render in the preview as it lands.
- Give each script a short \`description\` the user can read, such as "Find signup tables" or "Save the app's 4 queries".`;

/**
 * A monitor run's version of CODEMODE_PROMPT_SECTION: it has no sub-agents
 * and no write tools, so neither is mentioned.
 */
export const ANALYSIS_CODEMODE_PROMPT_SECTION = CODEMODE_PROMPT_SECTION
  .replace(', dbt lookups, or `tools.spawn` sub-agents.', ', or dbt lookups.')
  .replace(/\n- Write tools \(.*$/m, '');

/** Which codemode section a mode gets: the builder's, a monitor run's (`analysis`), or everyone else's. */
export type CodemodeVariant = 'default' | 'builder' | 'analysis';

const CODEMODE_SECTIONS: Record<CodemodeVariant, string> = {
  default: CODEMODE_PROMPT_SECTION,
  builder: BUILDER_CODEMODE_PROMPT_SECTION,
  analysis: ANALYSIS_CODEMODE_PROMPT_SECTION,
};

/** A mode prompt as a run sends it: with the codemode section appended when codemode is on. */
export function withCodemodeSection(modePrompt: string, mode: CodemodeMode, variant: CodemodeVariant): string {
  if (mode !== 'only') return modePrompt;
  return `${modePrompt}\n\n${CODEMODE_SECTIONS[variant]}`;
}
