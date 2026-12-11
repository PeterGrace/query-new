/**
 * The answer to save when a run completes without one.
 *
 * Only a turn that ends the run (finishReason 'stop') counts as the answer;
 * text from a turn that also calls a tool is emitted as thinking. When the
 * model writes its answer in the same turn as a closing tool call (most often
 * a memory write) and then says nothing after the tool result, the run
 * completes with an empty reply even though the answer was generated. Fall
 * back to the last such text so the answer is not lost.
 *
 * Returns null when there is an answer already, or no text to fall back to.
 */
export function recoverEmptyAnswer(answer: string, lastToolTurnText: string | null): string | null {
  if (answer.trim()) return null;
  const text = lastToolTurnText?.trim();
  return text ? text : null;
}
