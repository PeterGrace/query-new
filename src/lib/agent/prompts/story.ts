// Story blocks (src/lib/story): KPI tiles, slides, tables and callouts drawn
// under a chat reply with its charts. A per-user setting ("Visual story" in
// Settings, on by default) sent with each message; off, nothing here reaches
// the run.

import type Anthropic from '@anthropic-ai/sdk';
import { STORY_CHART_PROPERTIES } from '../tools/charts';
import { RENDER_BLOCK_TOOL_NAME } from '../tools/story';

/**
 * Whether a run gets story blocks: the sender has them on (undefined = the
 * default, on), plain chat (not drill-down, dashboards, workflows, builder or
 * reviews; run.ts counts a monitor run), and a surface that draws them: the
 * web chat, a monitor's report, or an eval run. MCP
 * and Slack get the writeup only, so they never pay for blocks no one sees.
 */
export function resolveStoryBlocks(input: { setting?: boolean; plainChat: boolean; surface?: string | null }): boolean {
  if (input.setting === false || !input.plainChat) return false;
  return input.surface === 'chat' || input.surface === 'eval' || input.surface === 'paper' || input.surface === 'monitor';
}

/**
 * The setting a message was sent with, from its `messages.metadata`, so a
 * queued or requeued message runs as its sender asked. Only `false` is ever
 * stored (on is the default), so older rows read as on.
 */
export function storyBlocksFromMetadata(metadata: unknown): boolean {
  return (metadata as { story_blocks?: unknown } | null)?.story_blocks !== false;
}

/** The run's tools with generate_chart's annotations and takeaway advertised. */
export function withStoryChartTool<T extends Pick<Anthropic.Tool, 'name' | 'input_schema'>>(tools: T[]): T[] {
  return tools.map((t) =>
    t.name === 'generate_chart'
      ? { ...t, input_schema: { ...t.input_schema, properties: { ...(t.input_schema.properties as Record<string, unknown>), ...STORY_CHART_PROPERTIES } } }
      : t,
  );
}

/** Appended to the chat mode prompt (before the cache boundary) in runs with story blocks. */
export const STORY_PROMPT_SECTION = `### The visual story

Besides your written answer, build the visuals the user sees under it, with \`generate_chart\` and \`${RENDER_BLOCK_TOOL_NAME}\`.
- **Your written answer does not change**: same format, same content, complete on its own. The visuals illustrate it; never write "see the chart below" in place of a finding.
- **Order is the story.** Visuals appear in the order the calls finish, so await them one after another in this order: 1) a \`kpis\` block with the headline figures, each with its delta vs the comparison period and a sparkline; 2) for each key finding, a \`slide\`: the headline is the conclusion as a sentence ("Mobile activation broke on Oct 9"), the visual is the evidence, and 2-3 notes say what to notice; 3) a \`table\` only when the reader needs exact figures to compare; 4) a \`callout\` only for a caveat or data-quality issue that changes how to read the numbers.
- **Point at what matters**: give charts \`annotations\` (event markers at a release or incident, a reference line at a target or prior level, a band for the normal range, highlights on the points you discuss) and a one-sentence \`takeaway\`.
- **Compute, never retype**: work out deltas, sparkline series and top rows in the script from query results and pass them in. Every figure must match your written answer.
- **Keep it tight**: 2-5 visuals. None for a single-number lookup, a definition or a schema question.
- Render only after the queries a visual shows have succeeded.`;
