import { db } from '@/lib/db';
import { sessionMemories } from '@/lib/db/schema';
import { eq, asc } from 'drizzle-orm';
import { recordClaudeCall } from '@/lib/db/usage-recorder';
import { buildAnthropicClient, getLlmProviderConfig, resolveModelId, thinkingOffFor } from './provider-config';

// Runs on llm.fastModel, resolved per call (the provider and its config are per call).

// One call, not three. This was three "specialist" calls that shared the same
// model, had no tools, and received byte-identical input — they differed only
// in which category to keep and which heading to emit, which is a distinction
// the prompt can carry. Collapsing them cuts retriever input tokens ~3x.
const MEMORY_RETRIEVAL_PROMPT = `Given a set of stored memory facts and the user's new query, select only the facts that will directly help answer the new query.

Output up to three markdown sections, in this order, omitting any section with nothing relevant:

## Data Structure & Schema — tables, columns, relationships, data types
## Prior Analysis & Findings — findings, conclusions, prior query results
## Workflow & Context — user preferences, completed work, pending items

If nothing in the stored facts is relevant to the new query, output nothing.`;

export async function retrieveSessionMemory(
  sessionId: string,
  orgId: string,
  newUserQuery: string,
  attribution?: { userId?: string; runId?: string },
): Promise<string> {
  try {
    // Load all session memories
    const memories = await db
      .select({ category: sessionMemories.category, content: sessionMemories.content })
      .from(sessionMemories)
      .where(eq(sessionMemories.sessionId, sessionId))
      .orderBy(asc(sessionMemories.createdAt));

    if (memories.length === 0) return '';

    // Format all facts as a structured list for the specialist agents
    const factsByCategory: Record<string, string[]> = {};
    for (const m of memories) {
      if (!factsByCategory[m.category]) factsByCategory[m.category] = [];
      factsByCategory[m.category].push(m.content);
    }

    const formattedFacts = Object.entries(factsByCategory)
      .map(([cat, facts]) => `### ${cat.toUpperCase()}\n${facts.map((f, i) => `${i + 1}. ${f}`).join('\n')}`)
      .join('\n\n');

    const agentInput = `STORED MEMORY FACTS:\n${formattedFacts}\n\nNEW USER QUERY: ${newUserQuery.slice(0, 500)}`;

    const llm = await getLlmProviderConfig(orgId);
    const client = await buildAnthropicClient(llm, { timeout: 30_000 }, llm.fastModel);
    const model = resolveModelId(llm.fastModel, llm);

    const result = await client.messages.create({
      model,
      // 1536, not 512: one response now carries all three sections.
      max_tokens: 1536,
      ...thinkingOffFor(model),
      system: MEMORY_RETRIEVAL_PROMPT,
      messages: [{ role: 'user', content: agentInput }],
    });

    // Attribute the retrieval call back to the parent run/user so that
    // multi-turn sessions don't silently consume Haiku tokens off the books.
    void recordClaudeCall({
      userId: attribution?.userId,
      runId: attribution?.runId,
      orgId,
      source: 'memory_retriever',
      model: result.model || model,
      usage: result.usage,
    });

    const body = result.content.find(b => b.type === 'text')?.text?.trim() ?? '';
    if (!body) return '';

    const memoryBlock = `# Session Memory\n*Relevant context retrieved from ${memories.length} stored facts across this session.*\n\n${body}`;
    console.log(`[memory-retriever] Built memory block (${memoryBlock.length} chars) from ${memories.length} facts`);
    return memoryBlock;
  } catch (err) {
    // Memory retrieval is best-effort — never fail the main run
    console.error('[memory-retriever] Error during retrieval:', err instanceof Error ? err.message : err);
    return '';
  }
}
