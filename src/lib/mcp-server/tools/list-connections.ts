import { OrgConfigError } from '@/lib/org-config/loader';
import { listRunConnections } from '@/lib/warehouse/run-connections';

/** LLM-facing tool description. This text is prompt engineering — see RFC §6. */
export const LIST_CONNECTIONS_DESCRIPTION = `List the data connections of the org, so a chart or table block with SQL can name the one the SQL ran on. Returns each connection's id, label, type (engine), dialect, whether it is the default, its description when it has one, and the schemas, datasets or databases it answers from (scope).

\`id\` is the value create_paper and edit_paper take as a block's \`connection\`. It is required there when the org has two or more connections, and may be omitted when it has one; the top-level \`connection_required\` says which. An empty list means the org runs on the deployment's default Snowflake warehouse, if one is configured: leave \`connection\` out. Write the block's SQL in the connection's dialect.

Read-only: it lists configuration, runs no query and returns no credentials.`;

export interface ListConnectionsResult {
  text: string;
  isError?: boolean;
}

/**
 * The org's connections for an MCP client, as the ids paper blocks take.
 *
 * Fields are picked one by one rather than spreading RunConnection: the type
 * carries no secrets today, but what an external client sees should change only
 * when someone edits this list. The org comes from the token (the caller runs
 * inside runWithOrg), never from an argument.
 */
export async function listConnections(orgId: string): Promise<ListConnectionsResult> {
  let connections;
  try {
    connections = await listRunConnections(orgId);
  } catch (err) {
    // The error can name hosts and settings: log it, tell the caller only what to do. A config that doesn't validate stays cached until an admin fixes it, so retrying won't help.
    console.error('[mcp] list_connections could not read the org connections:', err);
    if (err instanceof OrgConfigError) return { text: "The org's connection settings don't validate. An org admin can fix them in Settings → Databases.", isError: true };
    return { text: "The org's connections could not be read. Try again shortly.", isError: true };
  }
  return {
    text: JSON.stringify(
      {
        connection_required: connections.length > 1,
        connections: connections.map((c) => ({ id: c.id, label: c.label, type: c.type, dialect: c.dialect, default: c.default, ...(c.description && { description: c.description }), scope: c.scope })),
      },
      null,
      2,
    ),
  };
}
