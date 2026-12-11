/**
 * Marks a message as having arrived through the remote MCP server rather than
 * the web app, so the history UI can badge the conversation "MCP".
 *
 * It lives in its own module because both the MCP tool (which writes it) and
 * the sessions API (which reads it) need the value, and the sessions route must
 * not pull in the agent runtime that `tools/run-analysis` imports.
 */
export const MCP_SOURCE = 'claude-mcp' as const;
