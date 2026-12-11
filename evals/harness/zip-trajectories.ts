import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync, type Zippable } from 'fflate';
import { trajectoriesPathFor } from './trajectory-paths';

/**
 * Bundle a run's trajectories (trajectory.ts) into one zip to share:
 *
 *   npm run eval:zip -- evals/results/<timestamp>.json           # or its .trajectories dir
 *   npm run eval:zip -- evals/results/<timestamp>.trajectories out.zip
 *
 * Writes `<timestamp>.trajectories.zip` next to the directory unless an output
 * path is given. The files were redacted when the run saved them.
 */

/** The trajectories directory for `arg`: the directory itself, or the one next to a results file. */
export function resolveTrajectoryDir(arg: string): string {
  const dir = arg.endsWith('.json') ? trajectoriesPathFor(arg) : arg;
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`No trajectories at ${dir}. Pass a run's results file (evals/results/<timestamp>.json) or its .trajectories directory.`);
  }
  return dir;
}

/** Zip every trajectory in `dir` under a folder named after it; returns the archive path and file count. */
export function zipTrajectories(dir: string, out = `${dir.replace(/[/\\]+$/, '')}.zip`): { out: string; files: number } {
  const folder = path.basename(path.resolve(dir));
  const names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  if (names.length === 0) throw new Error(`${dir} has no trajectories`);
  const files: Zippable = Object.fromEntries(
    names.map((name) => {
      const file = path.join(dir, name);
      return [`${folder}/${name}`, [fs.readFileSync(file), { mtime: fs.statSync(file).mtime }]];
    }),
  );
  fs.writeFileSync(out, zipSync(files));
  return { out, files: names.length };
}

function main(argv: string[]): void {
  const [arg, out] = argv;
  if (!arg) {
    console.error('Usage: npm run eval:zip -- <evals/results/<timestamp>.json | <timestamp>.trajectories dir> [out.zip]');
    process.exitCode = 1;
    return;
  }
  try {
    const result = zipTrajectories(resolveTrajectoryDir(arg), out);
    console.log(`Wrote ${result.out} (${result.files} trajectories)`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
