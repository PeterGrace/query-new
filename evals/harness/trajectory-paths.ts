/**
 * Where a run's trajectories live, shared by the harness (trajectory.ts) and the
 * `eval:zip` CLI (zip-trajectories.ts). Kept free of imports: the CLI runs under
 * tsx, where trajectory.ts's `zidane` import does not resolve.
 */

/** `<stem>.trajectories`, next to the run's results file `<stem>.json`. */
export function trajectoriesPathFor(resultsFile: string): string {
  return `${resultsFile.replace(/\.json$/, '')}.trajectories`;
}
