// Client-safe and import-free (schema.ts loads it under Node's type
// stripping): how an MCP server an admin adds under integrations.mcp is
// named in the agent's tool names. The admin's name can be any text; its slug,
// letters and digits only, goes between "mcp_" and the tool's own name, so the
// first "_" after the prefix always ends the slug and a tool name maps back to
// exactly one server.

/** Prefix of every tool the generic MCP connector gives a run. */
export const MCP_TOOL_PREFIX = 'mcp_';
/** Servers one org may list. */
export const MAX_MCP_SERVERS = 10;
const MAX_SLUG = 20;

/** The server's slug: its name lowercased, accents dropped, [a-z0-9] only, at most 20 characters. Empty when the name has no letter or digit. */
export function mcpServerSlug(name: string): string {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, MAX_SLUG);
}

/** Prefix of the agent-facing names of one server's tools. */
export function mcpServerToolPrefix(slug: string): string {
  return `${MCP_TOOL_PREFIX}${slug}_`;
}

/** The slug of the server a tool name belongs to, or null for a name that isn't an MCP connector tool. */
export function mcpSlugOfTool(toolName: string): string | null {
  if (!toolName.startsWith(MCP_TOOL_PREFIX)) return null;
  const rest = toolName.slice(MCP_TOOL_PREFIX.length);
  const end = rest.indexOf('_');
  return end > 0 ? rest.slice(0, end) : null;
}
