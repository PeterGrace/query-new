import { config } from 'dotenv';
import path from 'node:path';
import type { TestProject } from 'vitest/node';
import { collectMode } from './collect';
import { startCollector, readCollected, readOverrideNotes, clearCollector } from './collector';
import { writeSuiteToDb } from './db-results';
import type { EvalPack } from './pack';
import {
  buildSuiteResult,
  coverageOf,
  failsOnMissing,
  loadBaseline,
  overrideLines,
  printMissing,
  printSummary,
  summarizeOverrides,
  writeResults,
} from './report';
import { hasRoutingCases, buildRoutingReport, writeRoutingReport, printRoutingSummary } from './routing-report';
import { postRunFailureToSlack, postSuiteToSlack } from './slack-report';
import { finishTrajectories, startTrajectories } from './trajectory';

// Collect mode runs on the env catalog-gen.ts sets alone, so the catalog doesn't depend on whose machine wrote it.
if (!collectMode()) config({ path: path.join(process.cwd(), '.env.local') });

/**
 * Delete eval profiles earlier runs left behind (see cleanup.ts). Done at the
 * start, not in teardown: orphans come from runs that died (Job deadline, OOM,
 * Ctrl-C), and a dead run never reaches its teardown. The current run has no
 * profiles yet, and the age cutoff spares any suite running at the same time.
 * Never fails the suite: a sweep error is logged and the run goes on.
 */
async function sweepLeftoverProfiles(): Promise<void> {
  try {
    // Dynamic: @/lib/db opens its pool at import, so it must load after config() above.
    const { findEvalProfiles, deleteEvalProfiles, describeEvalProfiles } = await import('./cleanup');
    const set = await findEvalProfiles();
    if (set.ids.length === 0) return;
    await deleteEvalProfiles(set.ids);
    console.log(`[eval] Removed leftover eval profiles:\n  ${describeEvalProfiles(set).join('\n  ')}`);
  } catch (err) {
    console.warn('[eval] could not remove leftover eval profiles (continuing):', err);
  }
}

/**
 * Say which LLM provider the cases will run on: a stored org config's llm
 * section wins over the env (in-cluster evals run the seeded pack), so the env
 * alone no longer tells you. Names the key's ref, never the key. Reads the
 * store directly rather than through getLlmProviderConfig, whose LISTEN
 * connection would keep this main process alive after the suite.
 *
 * Then check every model the run calls answers (preflight.ts), and throw if one
 * can't. preflight returns that throw as a failure instead of aborting on it (see there).
 */
async function checkLlmProvider() {
  let llm;
  try {
    const { getLatestOrgConfigVersion } = await import('@/lib/org-config/store');
    const { OrgConfigError, readStoredOrgConfig } = await import('@/lib/org-config/loader');
    const { resolveLlmProviderConfig } = await import('@/lib/agent/provider-config');
    const { SINGLE_ORG_ID } = await import('@/lib/db/schema');
    // Evals run as the deployment's own org.
    const row = await getLatestOrgConfigVersion(SINGLE_ORG_ID);
    const section = row ? readStoredOrgConfig(row).sections.llm : undefined;
    if (section instanceof OrgConfigError) throw section;
    llm = resolveLlmProviderConfig(section, SINGLE_ORG_ID);
    console.log(
      `[eval] LLM provider: ${llm.provider} from ${llm.source} → ${llm.baseURL ?? 'SDK default'}` +
        `${llm.inferenceProfile ? ` (profile ${llm.inferenceProfile})` : ''}, key ${llm.apiKeyRef}`,
    );
  } catch (err) {
    console.warn(`[eval] could not resolve the LLM provider: ${(err as Error).message}`);
    return;
  }
  const { preflightModels } = await import('./preflight');
  await preflightModels(llm);
}

/**
 * A self-contained pack's org config and warehouse (pack-preflight.ts), then
 * the LLM provider, inside one pool's lifetime: the store and secret: refs
 * are read from the database. A failed pack check throws, aborting the run
 * before any case starts: every case would run against the wrong org or no
 * warehouse. A failed model preflight is returned instead (see globalSetup).
 */
async function preflight(pack: EvalPack): Promise<string | undefined> {
  const { getPool } = await import('@/lib/db');
  try {
    if (pack.selfContained) {
      const { checkSelfContainedPack } = await import('./pack-preflight');
      const { getLatestOrgConfigVersion } = await import('@/lib/org-config/store');
      const { testWarehouseConnection } = await import('@/lib/warehouse/adapters/snowflake/test-connection');
      const { SINGLE_ORG_ID } = await import('@/lib/db/schema');
      await checkSelfContainedPack(pack, {
        latestVersion: () => getLatestOrgConfigVersion(SINGLE_ORG_ID),
        testConnection: (section) => testWarehouseConnection(section, SINGLE_ORG_ID),
      });
    }
    // A failed preflight warns rather than aborts: throwing here skips the teardown,
    // the only place the run reports to Slack, so a bad model id silenced the nightly.
    // The summary names the failed models instead, the run goes on, and it still exits 1.
    return await checkLlmProvider().then(
      () => undefined,
      (err: unknown) => {
        const message = (err instanceof Error ? err.message : String(err)) || 'Model preflight failed';
        console.warn(`[eval] ${message}\n[eval] Running the suite anyway; cases that call these models will fail.`);
        return message;
      },
    );
  } finally {
    // The cases run in forked workers with their own pools; this one is done.
    await getPool().end();
    globalThis._pgPool = undefined;
  }
}

/** Move the run's trajectories next to its results file, or drop them without one. Never fails teardown. */
function publishTrajectories(resultsFile: string | null): void {
  try {
    const trajectories = finishTrajectories(resultsFile);
    if (trajectories) {
      const rel = path.relative(process.cwd(), trajectories);
      console.log(`Trajectories written to ${rel} (bundle them with: npm run eval:zip -- ${rel})`);
    }
  } catch (err) {
    console.warn('[eval] could not move the trajectories next to the results (continuing):', err);
  }
}

/**
 * vitest globalSetup: remove profiles earlier runs left behind, check a
 * self-contained pack's org config and warehouse, log the LLM provider, check
 * its models answer and open this run's own result file before the suite, then on
 * teardown aggregate every case result into a timestamped report and diff it
 * against the pack's committed baseline. Runs once in the main process, around all
 * eval files. A run missing baseline cases its configuration selected fails
 * (see coverageOf, failsOnMissing).
 */
export default async function globalSetup(project: TestProject) {
  // Collect mode runs no case, so there is nothing to check, sweep or report.
  if (collectMode()) return async () => {};
  const pack = project.getProvidedContext().evalPack;
  // Sweep first: preflight ends the shared pool that cleanup.ts's db uses.
  await sweepLeftoverProfiles();
  const preflightFailure = await preflight(pack).catch(async (err: unknown) => {
    // An aborted setup never reaches the teardown, so tell Slack here.
    await postRunFailureToSlack((err instanceof Error ? err.message : String(err)) || 'Eval preflight failed');
    throw err;
  });
  startCollector();
  startTrajectories();
  const suiteStart = Date.now();

  return async () => {
    // Teardown runs after vitest has set the exit code from the tests, so this only ever raises it.
    if (preflightFailure) process.exitCode = 1;
    try {
      await reportSuite(project, pack, suiteStart, preflightFailure);
    } catch (err) {
      // A throw here (e.g. a half-written collector line) would otherwise end the run before Slack hears of it.
      // The preflight failure is usually the root cause, so it leads: Slack's section cut drops the tail, not it.
      // The teardown line is capped at 1000 code points (Array.from, so a surrogate pair isn't split).
      const reason = Array.from(`Eval teardown failed: ${(err instanceof Error ? err.message : String(err)) || 'unknown error'}`)
        .slice(0, 1000)
        .join('');
      await postRunFailureToSlack([preflightFailure, reason].filter(Boolean).join('\n'));
      throw err;
    }
  };
}

async function reportSuite(project: TestProject, pack: EvalPack, suiteStart: number, preflightFailure: string | undefined) {
  const cases = readCollected();
  const overrides = summarizeOverrides(readOverrideNotes());
  const baseline = loadBaseline(pack.baselinePath);
  const coverage = coverageOf(
    cases,
    baseline,
    {
      testNamePattern: project.vitest.config.testNamePattern,
      // filenamePattern is the CLI's file filters; vitest has no public getter for it.
      files: (project.vitest as unknown as { filenamePattern?: string[] }).filenamePattern,
    },
    process.env,
    overrides?.off,
  );
  if (failsOnMissing(coverage)) process.exitCode = 1;
  if (cases.length === 0) {
    console.log('\n(no eval cases recorded)');
    // Every selected case may have been off in the UI: say so.
    const overrideNote = overrideLines(overrides);
    if (overrideNote.length > 0) console.log(overrideNote.join('\n'));
    printMissing(coverage, baseline?.cases.length ?? 0);
    publishTrajectories(null);
    await postRunFailureToSlack(['No eval cases recorded.', ...overrideNote, preflightFailure].filter(Boolean).join('\n'));
    return;
  }
  const timestamp = new Date().toISOString();
  const suite = buildSuiteResult(cases, timestamp, Date.now() - suiteStart, overrides);
  const file = writeResults(suite);
  // Before anything else can throw: a teardown that fails after this keeps them next to the results file.
  // One that fails before it leaves the staging directory in place to debug from.
  publishTrajectories(file);
  printSummary(suite, baseline, coverage);
  console.log(`\nResults written to ${path.relative(process.cwd(), file)}`);

  await postSuiteToSlack(suite, pack, coverage.missing, preflightFailure);
  // EVAL_RESULTS_TO_DB=1 only; never throws.
  await writeSuiteToDb(suite, pack);

  // If any table-routing cases ran, also emit the routing scoring matrix.
  if (hasRoutingCases(cases)) {
    const routing = buildRoutingReport(cases, timestamp);
    const routingFile = writeRoutingReport(routing);
    printRoutingSummary(routing, pack.routingBaselinePath);
    console.log(`\nRouting report written to ${path.relative(process.cwd(), routingFile)}`);
  }

  clearCollector();
}
