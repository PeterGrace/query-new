import fs from 'node:fs';
import path from 'node:path';

/**
 * With EVAL_TRACE_DIR set, write a trace (tool inputs, results, final text) to
 * `<dir>/<name>.json`. Results files keep tool names only and the run's rows are
 * deleted afterwards, so this is the only way to read the SQL a run executed.
 * Off by default; a failure to write never fails the case.
 */
export function dumpTrace(name: string, trace: unknown): void {
  const dir = process.env.EVAL_TRACE_DIR;
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(trace, null, 2));
  } catch {
    // best-effort
  }
}
