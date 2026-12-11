import { db } from '@/lib/db';
import { sessionMemories } from '@/lib/db/schema';
import { recordClaudeCall } from '@/lib/db/usage-recorder';
import { buildAnthropicClient, getLlmProviderConfig, resolveModelId, thinkingOffFor, type LlmProviderConfig } from './provider-config';
import { jsonOnlyRule, outputConfigFor, parseJsonObject } from './structured-output';

// Runs on llm.fastModel, resolved per call (the provider and its config are per call).

const EXTRACTION_PROMPT = `You are a memory extraction agent. Given a conversation exchange (user query + assistant response), extract structured facts into 5 categories.

Categories:
- schema: Tables, columns, relationships, data types discovered about the data
- insight: Key analytical findings, patterns, anomalies, conclusions
- query_result: Summary of what specific queries returned (not raw data — just the key numbers/findings)
- preference: User goals, analytical direction, what they care about, constraints they mentioned
- temporal: What was completed this turn, what is in progress, what comes next

Rules:
- Only extract facts that would be useful context in future turns
- Be concise — each content string should be 1-3 sentences max
- Skip trivial facts (e.g. "user asked a question")
- If a category has nothing meaningful, omit it
- There is no minimum: an exchange with nothing worth carrying forward returns an empty list

Example output:
{"facts": [
  {"category": "schema", "content": "ORDERS table has columns: ORDER_ID (PK), CUSTOMER_ID (FK), AMOUNT, STATUS, CREATED_AT. Partitioned by month."},
  {"category": "insight", "content": "Revenue dropped 23% in Q3 2024 vs Q3 2023, concentrated in the EMEA region."},
  {"category": "query_result", "content": "Top 10 customers by revenue query returned: Acme Corp ($4.2M), TechCo ($3.8M), ... covering 34% of total revenue."},
  {"category": "preference", "content": "User wants to focus on year-over-year comparisons and is specifically interested in churn drivers."},
  {"category": "temporal", "content": "Completed: revenue trend analysis. Next: drill into customer segment breakdown."}
]}`;

/**
 * The prompt actually sent: the base prompt, plus the strict-JSON rule on
 * providers that can't enforce {@link EXTRACTION_SCHEMA}. A function, not a
 * const, because the provider is resolved per call.
 */
function extractionPrompt(llm: LlmProviderConfig): string {
  return (
    EXTRACTION_PROMPT +
    jsonOnlyRule('{"facts":[{"category":"schema"|"insight"|"query_result"|"preference"|"temporal","content":"<1-3 sentences>"}]}', llm, llm.fastModel)
  );
}

const MEMORY_CATEGORIES = ['schema', 'insight', 'query_result', 'preference', 'temporal'] as const;
const VALID_CATEGORIES: ReadonlySet<string> = new Set(MEMORY_CATEGORIES);

/**
 * Structured-output schema for extraction — sent only where the provider
 * accepts it. On the direct API it guarantees the shape and the `category`
 * enum. On Bedrock the gateway rejects `output_config.format`, so the shape
 * rests on {@link extractionPrompt}'s appended format rule, and the category
 * set is enforced by the {@link VALID_CATEGORIES} filter in `runExtraction`
 * instead — without that filter an out-of-set category would reach the database.
 */
const EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    facts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: [...MEMORY_CATEGORIES] },
          content: { type: 'string', description: '1-3 sentences.' },
        },
        required: ['category', 'content'],
        additionalProperties: false,
      },
    },
  },
  required: ['facts'],
  additionalProperties: false,
} as const;

interface MemoryFact {
  category: string;
  content: string;
}

// Tracks in-flight extractSessionMemory calls by runId so callers that need to
// tear down a run's rows (e.g. the eval harness deleting its seeded session)
// can wait for the fire-and-forget extraction to finish first, instead of
// racing a claude_calls insert against a cascaded run deletion.
const inFlightByRunId = new Map<string, Promise<void>>();

export function waitForMemoryExtraction(runId: string | null | undefined): Promise<void> {
  if (!runId) return Promise.resolve();
  return inFlightByRunId.get(runId) ?? Promise.resolve();
}

export function extractSessionMemory(
  sessionId: string,
  orgId: string,
  messageId: string | null,
  userMessage: string,
  assistantResponse: string,
  attribution?: { userId?: string; runId?: string },
): Promise<void> {
  const promise = runExtraction(sessionId, orgId, messageId, userMessage, assistantResponse, attribution);

  const runId = attribution?.runId;
  if (runId) {
    const tracked = promise.finally(() => {
      if (inFlightByRunId.get(runId) === tracked) inFlightByRunId.delete(runId);
    });
    inFlightByRunId.set(runId, tracked);
  }

  return promise;
}

async function runExtraction(
  sessionId: string,
  orgId: string,
  messageId: string | null,
  userMessage: string,
  assistantResponse: string,
  attribution?: { userId?: string; runId?: string },
): Promise<void> {
  if (!assistantResponse.trim()) return;

  try {
    const llm = await getLlmProviderConfig(orgId);
    const client = await buildAnthropicClient(llm, { timeout: 30_000 }, llm.fastModel);
    const model = resolveModelId(llm.fastModel, llm);

    const exchangeSummary = `USER: ${userMessage.slice(0, 2000)}\n\nASSISTANT: ${assistantResponse.slice(0, 4000)}`;

    const response = await client.messages.create({
      model,
      max_tokens: 1024,
      ...thinkingOffFor(model),
      // Omitted on Bedrock — the Mantle gateway 400s on the field itself.
      ...outputConfigFor(EXTRACTION_SCHEMA, llm, llm.fastModel),
      system: extractionPrompt(llm),
      messages: [{ role: 'user', content: exchangeSummary }],
    });

    // Attribute the extraction call to the parent run/user. Awaited (not voided)
    // so this call's own claude_calls insert is included in the promise that
    // waitForMemoryExtraction() lets callers (e.g. the eval harness) wait on
    // before tearing down the run — see the in-flight registry above.
    await recordClaudeCall({
      userId: attribution?.userId,
      runId: attribution?.runId,
      orgId,
      source: 'memory_extractor',
      model: response.model || model,
      usage: response.usage,
    });

    const text = response.content.find(b => b.type === 'text')?.text?.trim() ?? '';

    // Truncation is the one case that still yields unparseable output, since a
    // cut-off response is incomplete JSON. Everything else is schema-guaranteed.
    if (response.stop_reason === 'max_tokens') {
      console.warn('[memory-extractor] extraction truncated by max_tokens — discarding');
      return;
    }
    if (!text) return;

    // Fence-tolerant: schema-enforced responses are already bare, but the
    // Bedrock path has only the prompt holding the format.
    const parsed = parseJsonObject<{ facts?: unknown }>(text);
    if (!parsed) {
      console.warn('[memory-extractor] Failed to parse extraction response:', text.slice(0, 200));
      return;
    }
    const facts = (parsed.facts ?? []) as MemoryFact[];

    if (!Array.isArray(facts) || facts.length === 0) return;

    const rows = facts
      // The category filter is what keeps the enum honest where the schema
      // isn't sent; it is a no-op on the direct API.
      .filter(f => f.category && f.content && VALID_CATEGORIES.has(f.category))
      .map(f => ({
        sessionId,
        messageId: messageId ?? undefined,
        category: f.category,
        content: f.content,
      }));

    if (rows.length > 0) {
      await db.insert(sessionMemories).values(rows);
      console.log(`[memory-extractor] Stored ${rows.length} memory facts for session ${sessionId}`);
    }
  } catch (err) {
    // Memory extraction is best-effort — never fail the main run
    console.error('[memory-extractor] Error during extraction:', err instanceof Error ? err.message : err);
  }
}
