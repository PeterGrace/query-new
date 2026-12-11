// Query results handed to the summary model for custom-instruction summaries.
// Rows go out as compact JSON arrays in column order (column names once) and
// stop at a character budget, so a large scheduled query stays cheap; the prompt
// says how many rows were shown so a partial view is never presented as the
// whole result.

export const SUMMARY_DATA_MAX_CHARS = 100_000;

export function formatRowsForSummary(
  columns: string[],
  rows: Record<string, unknown>[],
  maxChars = SUMMARY_DATA_MAX_CHARS,
): { text: string; shown: number } {
  const names = columns.length > 0 ? columns : Object.keys(rows[0] ?? {});
  const lines: string[] = [];
  let length = 0;
  for (const row of rows) {
    const line = JSON.stringify(names.map((name) => row[name] ?? null));
    if (lines.length > 0 && length + line.length > maxChars) break;
    lines.push(line);
    length += line.length + 1;
  }
  return { text: `${JSON.stringify(names)}\n${lines.join('\n')}`, shown: lines.length };
}
