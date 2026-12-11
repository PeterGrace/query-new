import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { runEvents, runs } from '@/lib/db/schema';
import { toColumnar, type RowObject } from './tabular';

/**
 * What review_analysis checks the agent's findings against: the tool calls the
 * run actually made (inputs and results), read back from run_events. Every
 * tool_result is persisted before the tool returns to the model (run.ts emit),
 * so by the time the agent calls review_analysis its earlier calls are there,
 * sub-agents' and codemode scripts' nested calls included.
 */

/** One stored run event, as run_events holds it. */
export interface StoredRunEvent {
  type: string;
  data: unknown;
}

export interface EvidenceCall {
  toolName: string;
  input: unknown;
  result: unknown;
  isError: boolean;
}

// Calls whose input or result the agent wrote itself (its own review, chart
// data it typed in, a sub-agent's prose report) or that only return docs and
// code: none of them is evidence for a number.
const NOT_EVIDENCE: ReadonlySet<string> = new Set([
  'review_analysis',
  'deep_research',
  'spawn',
  'memory',
  'ask_user',
  'generate_chart',
  'get_dbt_file',
  'search_dbt_code',
  'get_metrics_docs',
  'write_app_files',
  'read_app_files',
]);

export const EVIDENCE_LIMITS = {
  /** Whole evidence block; the oldest calls are dropped first beyond it. */
  maxChars: 40_000,
  /** Rows shown per tabular result. */
  maxRows: 50,
  /** A tabular result's rows, as JSON: fewer rows are shown for wide tables, and a single huge row is cut. */
  maxTableChars: 12_000,
  /** A non-SQL input, as JSON. */
  maxInputChars: 2_000,
  /** SQL text. */
  maxSqlChars: 6_000,
  /** A non-tabular result, as JSON. */
  maxResultChars: 4_000,
} as const;

/** The tag the reviewer prompt fences the evidence in. */
export const EVIDENCE_TAG = 'run_evidence';

// Any opening or closing EVIDENCE_TAG, spaced variants included ("< / run_evidence >").
const EVIDENCE_TAG_PATTERN = new RegExp(`<(?=\\s*/?\\s*${EVIDENCE_TAG})`, 'gi');

/** Escape tool text that would open or close the evidence fence, so a result can't step outside it. */
function fenceSafe(text: string): string {
  return text.replace(EVIDENCE_TAG_PATTERN, '<\\');
}

interface ToolEventData {
  toolName?: string;
  toolInput?: unknown;
  toolResult?: unknown;
  toolIsError?: boolean;
  callId?: string;
}

/** Pair tool_use with tool_result by callId; calls still without a result are left out. */
export function collectEvidenceCalls(events: readonly StoredRunEvent[]): EvidenceCall[] {
  const calls: (EvidenceCall & { done: boolean })[] = [];
  // Calls still waiting for their result, by callId, oldest first.
  const pending = new Map<string, (EvidenceCall & { done: boolean })[]>();
  for (const ev of events) {
    const data = (ev.data ?? {}) as ToolEventData;
    if (ev.type === 'tool_use') {
      const call = { toolName: data.toolName ?? 'unknown', input: data.toolInput, result: undefined, isError: false, done: false };
      calls.push(call);
      if (data.callId) pending.set(data.callId, [...(pending.get(data.callId) ?? []), call]);
    } else if (ev.type === 'tool_result' && data.callId) {
      const call = pending.get(data.callId)?.shift();
      if (!call) continue;
      call.result = data.toolResult;
      call.isError = data.toolIsError === true;
      call.done = true;
    }
  }
  return calls
    .filter((c) => c.done && !NOT_EVIDENCE.has(c.toolName))
    .map(({ toolName, input, result, isError }) => ({ toolName, input, result, isError }));
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}… [cut, ${text.length - max} more characters]`;
}

function formatInput(input: unknown): string {
  if (input && typeof input === 'object' && typeof (input as { sql?: unknown }).sql === 'string') {
    return `SQL:\n${cut((input as { sql: string }).sql.trim(), EVIDENCE_LIMITS.maxSqlChars)}`;
  }
  return `Input: ${cut(JSON.stringify(input ?? {}), EVIDENCE_LIMITS.maxInputChars)}`;
}

function isTable(value: unknown): value is { columns: string[]; rows: RowObject[] } {
  if (!value || typeof value !== 'object') return false;
  const { columns, rows } = value as { columns?: unknown; rows?: unknown };
  return (
    Array.isArray(columns) &&
    columns.every((c) => typeof c === 'string') &&
    Array.isArray(rows) &&
    rows.every((r) => r !== null && typeof r === 'object' && !Array.isArray(r))
  );
}

function formatResult(call: EvidenceCall): string {
  if (call.isError) return `Error: ${cut(String(call.result), EVIDENCE_LIMITS.maxResultChars)}`;
  if (isTable(call.result)) {
    const { columns, rows } = call.result;
    let shown = rows.slice(0, EVIDENCE_LIMITS.maxRows);
    let json = JSON.stringify(toColumnar(columns, shown));
    while (json.length > EVIDENCE_LIMITS.maxTableChars && shown.length > 1) {
      shown = shown.slice(0, Math.max(1, Math.floor((shown.length * EVIDENCE_LIMITS.maxTableChars) / json.length)));
      json = JSON.stringify(toColumnar(columns, shown));
    }
    const count = `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`;
    const head = rows.length > shown.length ? `Result: ${count}, first ${shown.length} shown` : `Result: ${count}`;
    const truncated = (call.result as { truncated?: unknown }).truncated === true ? ' (the query returned more rows than it fetched)' : '';
    return `${head}${truncated}\n${cut(json, EVIDENCE_LIMITS.maxTableChars)}`;
  }
  const text = typeof call.result === 'string' ? call.result : JSON.stringify(call.result ?? null);
  return `Result: ${cut(text, EVIDENCE_LIMITS.maxResultChars)}`;
}

export interface FormattedEvidence {
  /** Calls numbered from 1 in run order; empty when none were recorded. */
  text: string;
  /** Evidence calls the run made. */
  total: number;
  /** The oldest of them, left out to stay within maxChars. */
  omitted: number;
}

/** Render the calls for the reviewer, keeping the most recent within the size budget. */
export function formatEvidence(calls: readonly EvidenceCall[]): FormattedEvidence {
  // Escaped before the budget below, so the escapes count towards maxChars.
  const blocks = calls.map((call, i) => fenceSafe(`### Call ${i + 1}: ${call.toolName}\n${formatInput(call.input)}\n${formatResult(call)}`));
  const separator = '\n\n';
  const kept: string[] = [];
  let size = 0;
  // Every part of a block is capped above, so even the newest block, always kept, fits within maxChars.
  for (let i = blocks.length - 1; i >= 0; i--) {
    const added = blocks[i].length + (kept.length > 0 ? separator.length : 0);
    if (kept.length > 0 && size + added > EVIDENCE_LIMITS.maxChars) break;
    kept.unshift(blocks[i]);
    size += added;
  }
  return { text: kept.join(separator), total: calls.length, omitted: calls.length - kept.length };
}

/**
 * The run's evidence, read from run_events, only when the run is `orgId`'s
 * (run_events has no org_id; its run's does). The server cancels the read after
 * `statementTimeoutMs`, so a caller that stops waiting doesn't leave it holding
 * a pool connection for the pool's much longer statement_timeout.
 */
export async function loadRunEvidence(orgId: string, runId: string, statementTimeoutMs: number): Promise<FormattedEvidence> {
  const events = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('statement_timeout', ${String(statementTimeoutMs)}, true)`);
    return tx
      .select({ type: runEvents.type, data: runEvents.data })
      .from(runEvents)
      .innerJoin(runs, eq(runs.id, runEvents.runId))
      .where(and(eq(runEvents.runId, runId), eq(runs.orgId, orgId), inArray(runEvents.type, ['tool_use', 'tool_result'])))
      .orderBy(asc(runEvents.seq));
  });
  return formatEvidence(collectEvidenceCalls(events));
}
