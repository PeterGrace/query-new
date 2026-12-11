/**
 * Numeric settings read from the environment.
 *
 * `Number(process.env.X || fallback)` looks safe but is not: a typo, an empty
 * string that survived a templating step, `0`, or a negative all parse to a
 * value that silently disables the limit they configure — an unbounded rate
 * limit, a timeout that fires before the work starts, a proxy-hop count that
 * indexes off the end of the chain. Every one of these knobs is a positive
 * whole count or duration, so anything else is a bad deploy value and the
 * documented default is the safe answer.
 */
export function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    console.warn(
      `[mcp] Ignoring ${name}=${JSON.stringify(raw)} — expected a positive integer. Using ${fallback}.`,
    );
    return fallback;
  }

  return parsed;
}

/**
 * How long the server holds a `run_analysis` request open before answering
 * with a session id and a deep link instead of the analysis itself.
 *
 * A short grace wait, not a maximum: it is sized to how long analyses actually
 * take, so the quick ones come back in one call and anything longer is handed
 * to `get_analysis_result` rather than held open. Waiting longer spends a
 * held-open request and a blocked tool slot to learn what a single row read
 * reports just as well.
 *
 * 30 seconds also keeps us under the 60-second timer Claude Code puts on the
 * *first response byte* of an HTTP MCP call, which is what lets the setup
 * instructions be a plain `claude mcp add` with no `timeout` field. Raising
 * this near or past 60s brings that client-side abort back, and the entry then
 * needs a `timeout` written by hand — see docs/MCP_SERVER.md.
 */
export function analysisTimeoutMs(): number {
  return positiveIntEnv('MCP_ANALYSIS_TIMEOUT_MS', 30_000);
}
