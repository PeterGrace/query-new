import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { TestProject } from 'vitest/node';
import { readCollected, readOverrideNotes, startCollector } from './collector';
import { loadBaseline, printSummary, writeResults } from './report';
import { writeRoutingReport } from './routing-report';
import { postRunFailureToSlack, postSuiteToSlack } from './slack-report';
import { preflightModels } from './preflight';
import { finishTrajectories, startTrajectories } from './trajectory';
import { checkSelfContainedPack } from './pack-preflight';
import type { EvalPack } from './pack';
import type { CaseResult, SuiteResult } from './types';
import globalSetup from './global-setup';

// Everything that touches the DB, the network or evals/results is stubbed: this
// pins how setup runs the model preflight, and how teardown turns missing
// baseline cases into the run's exit code.
vi.mock('dotenv', () => ({ config: vi.fn() }));
vi.mock('@/lib/org-config/store', () => ({ getLatestOrgConfigVersion: async () => null }));
vi.mock('@/lib/org-config/loader', () => ({ OrgConfigError: class extends Error {}, readStoredOrgConfig: vi.fn() }));
const ENV_LLM = { provider: 'anthropic', source: 'env', apiKeyRef: 'env:ANTHROPIC_API_KEY' };
const { resolveLlm } = vi.hoisted(() => ({ resolveLlm: vi.fn() }));
vi.mock('@/lib/agent/provider-config', () => ({ resolveLlmProviderConfig: resolveLlm }));
vi.mock('./cleanup', () => ({ findEvalProfiles: async () => ({ ids: [] }), deleteEvalProfiles: vi.fn(), describeEvalProfiles: vi.fn() }));
vi.mock('./preflight', () => ({ preflightModels: vi.fn() }));
vi.mock('./pack-preflight', () => ({ checkSelfContainedPack: vi.fn() }));
vi.mock('@/lib/warehouse/adapters/snowflake/test-connection', () => ({ testWarehouseConnection: vi.fn() }));
const { poolEnd } = vi.hoisted(() => ({ poolEnd: vi.fn(async () => {}) }));
vi.mock('@/lib/db', () => ({ getPool: () => ({ end: poolEnd }) }));
vi.mock('./collector', () => ({ startCollector: vi.fn(), readCollected: vi.fn(), readOverrideNotes: vi.fn(() => []), clearCollector: vi.fn() }));
vi.mock('./slack-report', () => ({ postSuiteToSlack: vi.fn(), postRunFailureToSlack: vi.fn() }));
vi.mock('./trajectory', () => ({ startTrajectories: vi.fn(), finishTrajectories: vi.fn(() => null) }));
vi.mock('./report', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./report')>();
  return {
    ...actual,
    writeResults: vi.fn(() => '/dev/null/run.json'),
    printSummary: vi.fn(actual.printSummary),
    loadBaseline: vi.fn(),
  };
});
vi.mock('./routing-report', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./routing-report')>()),
  writeRoutingReport: vi.fn(() => '/dev/null/routing.json'),
}));

function c(id: string): CaseResult {
  return {
    caseId: id, mode: 'analytics', weight: 1, passThreshold: 0.7, status: 'completed', overall: 1, passed: true,
    grades: [], toolCalls: [], durationMs: 1, tokens: { input: 0, output: 0 }, judgeTokens: { input: 0, output: 0 },
  };
}
/** A table-routing case or, with an @dashboard id, its dashboard-mode mirror. */
function routed(id: string): CaseResult {
  return {
    ...c(id),
    mode: id.endsWith('@dashboard') ? 'dashboard' : 'analytics',
    routing: { layer: 'marts', domain: 'core', difficulty: 'easy', expectedTables: [], referencedModels: [],
      primaryHit: true, secondaryHit: false, judgeUsed: false },
  };
}
// Shaped like the committed baseline: chat cases plus the routing suite's @dashboard mirrors.
const baseline = { cases: [c('a'), c('b'), routed('r1'), routed('r1@dashboard')] } as SuiteResult;
const chatOnly = [c('a'), c('b'), routed('r1')];
const everything = [...chatOnly, routed('r1@dashboard')];

// A pack that is not self-contained: it runs on the deployment's own org config, against the baselines in the pack.
const EXAMPLE: EvalPack = {
  dir: '/app/packs/example/evals',
  label: 'packs/example/evals',
  source: 'ORG_CONFIG_PACK',
  include: 'packs/example/evals/cases/**/*.eval.ts',
  selfContained: false,
  baselinePath: '/app/packs/example/evals/baseline.json',
  routingBaselinePath: '/app/packs/example/evals/routing-baseline.json',
};
const ACME: EvalPack = {
  dir: '/app/packs/acme/evals',
  label: 'packs/acme/evals',
  source: 'EVAL_PACK',
  include: 'packs/acme/evals/cases/**/*.eval.ts',
  selfContained: true,
  baselinePath: '/app/packs/acme/evals/baseline.json',
  routingBaselinePath: '/app/packs/acme/evals/routing-baseline.json',
};

function project(cli: { testNamePattern?: RegExp; filenamePattern?: string[] } = {}, evalPack = EXAMPLE): TestProject {
  return {
    vitest: { config: { testNamePattern: cli.testNamePattern }, filenamePattern: cli.filenamePattern },
    getProvidedContext: () => ({ evalPack }),
  } as unknown as TestProject;
}

async function runSuite(p: TestProject, ran: CaseResult[]) {
  vi.mocked(readCollected).mockReturnValue(ran);
  const teardown = await globalSetup(p);
  await teardown();
}

describe('globalSetup teardown: baseline cases that did not run', () => {
  beforeEach(() => {
    vi.mocked(loadBaseline).mockReturnValue(baseline);
    resolveLlm.mockReset().mockReturnValue(ENV_LLM);
    vi.mocked(preflightModels).mockReset();
    vi.mocked(postSuiteToSlack).mockReset();
    vi.mocked(postRunFailureToSlack).mockReset();
    vi.mocked(finishTrajectories).mockReset().mockReturnValue(null);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'table').mockImplementation(() => {});
    vi.stubEnv('EVAL_ALLOW_MISSING', '');
    for (const name of ['EVAL_MODES', 'ROUTING_MODES', 'ROUTING_LAYERS', 'ROUTING_DOMAINS', 'ROUTING_DIFFICULTY', 'ROUTING_IDS', 'ROUTING_LIMIT', 'ROUTING_SAMPLE']) {
      vi.stubEnv(name, '');
    }
    process.exitCode = undefined;
  });
  afterEach(() => {
    process.exitCode = undefined;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test('default modes: the dashboard mirrors are counted as filtered, and the run passes', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runSuite(project(), chatOnly);
    expect(process.exitCode).toBeUndefined();
    expect(log.mock.calls.map((a) => String(a[0]))).toContain(
      "\n1 of 4 baseline case(s) filtered out by this run's configuration (1 dashboard mode off (EVAL_MODES)).",
    );
    expect(postSuiteToSlack).toHaveBeenCalledWith(expect.anything(), EXAMPLE, [], undefined);
  });

  test('all modes: a dashboard mirror that did not run fails and tells Slack', async () => {
    vi.stubEnv('ROUTING_MODES', 'analytics,dashboard');
    await runSuite(project(), chatOnly);
    expect(process.exitCode).toBe(1);
    expect(postSuiteToSlack).toHaveBeenCalledWith(expect.anything(), EXAMPLE, ['r1@dashboard'], undefined);
  });

  test('a case the configuration selected that did not run fails', async () => {
    await runSuite(project(), [c('a'), routed('r1')]);
    expect(process.exitCode).toBe(1);
    expect(postSuiteToSlack).toHaveBeenCalledWith(expect.anything(), EXAMPLE, ['b'], undefined);
  });

  test('a run that recorded no case at all fails too, and says so in Slack', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await runSuite(project(), []);
    expect(process.exitCode).toBe(1);
    expect(warn.mock.calls.map((a) => String(a[0])).join('\n')).toContain('3 of 4 baseline case(s) did not run');
    expect(postSuiteToSlack).not.toHaveBeenCalled();
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith('No eval cases recorded.');
  });

  test('posts the summary under the pack that ran', async () => {
    await runSuite(project({}, ACME), chatOnly);
    expect(postSuiteToSlack).toHaveBeenCalledWith(expect.anything(), ACME, expect.anything(), undefined);
  });

  test('a run with routing cases writes its routing report through writeRoutingReport', async () => {
    vi.mocked(writeRoutingReport).mockClear();
    await runSuite(project(), chatOnly);
    expect(writeRoutingReport).toHaveBeenCalledOnce();
  });

  test('teardown moves the trajectories next to the results file', async () => {
    await runSuite(project(), chatOnly);
    expect(finishTrajectories).toHaveBeenCalledWith('/dev/null/run.json');
  });

  test('teardown says how to zip the trajectories it moved', async () => {
    vi.mocked(finishTrajectories).mockReturnValue('/dev/null/run.trajectories');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runSuite(project(), chatOnly);
    expect(log.mock.calls.map((a) => String(a[0])).join('\n')).toContain('npm run eval:zip -- ');
  });

  test('trajectories that cannot be moved are a warning, and teardown still reports to Slack', async () => {
    vi.mocked(finishTrajectories).mockImplementation(() => {
      throw new Error('EXDEV');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await runSuite(project(), chatOnly);
    expect(String(warn.mock.calls.at(-1)?.[0])).toContain('could not move the trajectories');
    expect(postSuiteToSlack).toHaveBeenCalledOnce();
  });

  test('a run that recorded no case drops its trajectory directory', async () => {
    await runSuite(project(), []);
    expect(finishTrajectories).toHaveBeenCalledWith(null);
  });

  test('a run with every baseline case leaves the exit code alone', async () => {
    vi.stubEnv('EVAL_MODES', 'analytics,dashboard');
    await runSuite(project(), everything);
    expect(process.exitCode).toBeUndefined();
  });

  test('-t and file filters only count what did not run', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubEnv('ROUTING_MODES', 'analytics,dashboard');
    await runSuite(project({ testNamePattern: /a/ }), [c('a')]);
    expect(process.exitCode).toBeUndefined();
    await runSuite(project({ filenamePattern: ['analytics.eval.ts'] }), [c('a')]);
    expect(process.exitCode).toBeUndefined();
    const logged = log.mock.calls.map((a) => String(a[0]));
    expect(logged).toContain("\n3 of 4 baseline case(s) filtered out by this run's configuration (3 -t a).");
    expect(logged).toContain("\n3 of 4 baseline case(s) filtered out by this run's configuration (3 files analytics.eval.ts).");
    expect(postSuiteToSlack).toHaveBeenLastCalledWith(expect.anything(), EXAMPLE, [], undefined);
  });

  test('a ROUTING_* filter covers routing cases only', async () => {
    vi.stubEnv('ROUTING_SAMPLE', '20');
    await runSuite(project(), [c('a'), c('b')]);
    expect(process.exitCode).toBeUndefined();
    await runSuite(project(), [c('a')]);
    expect(process.exitCode).toBe(1);
  });

  test('EVAL_ALLOW_MISSING=1 reports missing cases without failing', async () => {
    vi.stubEnv('EVAL_ALLOW_MISSING', '1');
    vi.stubEnv('ROUTING_MODES', 'analytics,dashboard');
    await runSuite(project(), chatOnly);
    expect(process.exitCode).toBeUndefined();
    expect(postSuiteToSlack).toHaveBeenLastCalledWith(expect.anything(), EXAMPLE, ['r1@dashboard'], undefined);
  });

  test('a case off in the UI is left out, not missing, and the suite says what the overrides did', async () => {
    vi.mocked(readOverrideNotes).mockReturnValueOnce([
      { caseId: 'b', state: 'off' },
      { caseId: 'a', state: 'applied' },
    ]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runSuite(project(), [c('a'), routed('r1')]);
    expect(process.exitCode).toBeUndefined();
    expect(log.mock.calls.map((a) => String(a[0]))).toContain(
      "\n2 of 4 baseline case(s) filtered out by this run's configuration (1 off in the UI, 1 dashboard mode off (EVAL_MODES)).",
    );
    expect(postSuiteToSlack).toHaveBeenCalledWith(expect.objectContaining({ overrides: { applied: ['a'], off: ['b'] } }), EXAMPLE, [], undefined);
  });

  test('a run whose only case was off in the UI says so in Slack', async () => {
    vi.mocked(readOverrideNotes).mockReturnValueOnce([{ caseId: 'b', state: 'off' }]);
    await runSuite(project({ testNamePattern: /b/ }), []);
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith('No eval cases recorded.\nOff in the UI: b');
  });
});

describe('globalSetup: model preflight', () => {
  beforeEach(() => {
    vi.mocked(preflightModels).mockReset();
    resolveLlm.mockReset().mockReturnValue(ENV_LLM);
    poolEnd.mockClear();
    vi.mocked(startCollector).mockClear();
    vi.mocked(postRunFailureToSlack).mockReset();
    vi.mocked(loadBaseline).mockReturnValue(baseline);
    vi.mocked(postSuiteToSlack).mockReset();
    vi.mocked(readCollected).mockReset();
    vi.mocked(startTrajectories).mockClear();
    vi.mocked(finishTrajectories).mockReset().mockReturnValue(null);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    for (const name of ['EVAL_ALLOW_MISSING', 'EVAL_MODES', 'ROUTING_MODES', 'ROUTING_LAYERS', 'ROUTING_DOMAINS', 'ROUTING_DIFFICULTY', 'ROUTING_IDS', 'ROUTING_LIMIT', 'ROUTING_SAMPLE']) {
      vi.stubEnv(name, '');
    }
    process.exitCode = undefined;
  });
  afterEach(() => {
    process.exitCode = undefined;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test('checks the resolved provider before the suite starts', async () => {
    vi.spyOn(console, 'table').mockImplementation(() => {});
    await runSuite(project(), chatOnly);
    expect(preflightModels).toHaveBeenCalledWith(expect.objectContaining({ provider: 'anthropic', source: 'env' }));
    expect(postSuiteToSlack).toHaveBeenCalledExactlyOnceWith(expect.anything(), EXAMPLE, [], undefined);
    expect(process.exitCode).toBeUndefined();
  });

  test('an unresolvable provider skips the preflight with a warning, and setup goes on', async () => {
    resolveLlm.mockImplementation(() => {
      throw new Error('LLM_PROVIDER=bedrock but AWS_BEARER_TOKEN_BEDROCK is not set.');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(globalSetup(project())).resolves.toBeTypeOf('function');
    expect(preflightModels).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[eval] could not resolve the LLM provider: LLM_PROVIDER=bedrock but AWS_BEARER_TOKEN_BEDROCK is not set.');
  });

  test('a failed preflight warns, runs the suite, and puts the failure in the Slack summary', async () => {
    vi.mocked(preflightModels).mockRejectedValue(new Error('Model preflight failed on bedrock'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'table').mockImplementation(() => {});
    await runSuite(project(), chatOnly);
    expect(poolEnd).toHaveBeenCalledTimes(1);
    expect(startCollector).toHaveBeenCalledOnce();
    expect(warn.mock.calls.map((a) => String(a[0])).join('\n')).toContain('Model preflight failed on bedrock');
    expect(postSuiteToSlack).toHaveBeenCalledExactlyOnceWith(expect.anything(), EXAMPLE, [], 'Model preflight failed on bedrock');
    expect(process.exitCode).toBe(1);
  });

  test('an error with no message still reports a preflight failure', async () => {
    vi.mocked(preflightModels).mockRejectedValue(new Error());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'table').mockImplementation(() => {});
    await runSuite(project(), chatOnly);
    expect(postSuiteToSlack).toHaveBeenCalledExactlyOnceWith(expect.anything(), EXAMPLE, [], 'Model preflight failed');
  });

  test('a teardown that throws posts the error to Slack and rethrows it', async () => {
    vi.mocked(readCollected).mockImplementation(() => {
      throw new SyntaxError('Unexpected end of JSON input');
    });
    const teardown = await globalSetup(project());
    await expect(teardown()).rejects.toThrow('Unexpected end of JSON input');
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith('Eval teardown failed: Unexpected end of JSON input');
  });

  test('a teardown that throws a non-Error still posts, and keeps the preflight exit code', async () => {
    vi.mocked(preflightModels).mockRejectedValue(new Error('Model preflight failed on bedrock'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(readCollected).mockImplementation(() => {
      throw undefined;
    });
    const teardown = await globalSetup(project());
    await expect(teardown()).rejects.toBeUndefined();
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith('Model preflight failed on bedrock\nEval teardown failed: undefined');
    expect(process.exitCode).toBe(1);
  });

  test('a long teardown error is capped at 1000 chars after the preflight failure', async () => {
    vi.mocked(preflightModels).mockRejectedValue(new Error('Model preflight failed on bedrock'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(readCollected).mockImplementation(() => {
      throw new Error('x'.repeat(5000));
    });
    const teardown = await globalSetup(project());
    await expect(teardown()).rejects.toThrow();
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith(
      `Model preflight failed on bedrock\nEval teardown failed: ${'x'.repeat(978)}`,
    );
  });

  test('a long teardown error with no preflight failure is the capped single line', async () => {
    vi.mocked(readCollected).mockImplementation(() => {
      throw new Error('x'.repeat(5000));
    });
    const teardown = await globalSetup(project());
    await expect(teardown()).rejects.toThrow();
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith(`Eval teardown failed: ${'x'.repeat(978)}`);
  });

  test('the teardown cap does not split a surrogate pair', async () => {
    vi.mocked(readCollected).mockImplementation(() => {
      throw new Error('😀'.repeat(2000));
    });
    const teardown = await globalSetup(project());
    await expect(teardown()).rejects.toThrow();
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith(`Eval teardown failed: ${'😀'.repeat(978)}`);
  });

  test('a long preflight failure still leads the teardown alert', async () => {
    const preflight = `Model preflight failed on bedrock:\n  ${'y'.repeat(4000)}`;
    vi.mocked(preflightModels).mockRejectedValue(new Error(preflight));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(readCollected).mockImplementation(() => {
      throw new Error('Unexpected end of JSON input');
    });
    const teardown = await globalSetup(project());
    await expect(teardown()).rejects.toThrow('Unexpected end of JSON input');
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith(`${preflight}\nEval teardown failed: Unexpected end of JSON input`);
  });

  test('a failed preflight with no case recorded posts the failure as the run alert', async () => {
    vi.mocked(preflightModels).mockRejectedValue(new Error('Model preflight failed on bedrock'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await runSuite(project(), []);
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith('No eval cases recorded.\nModel preflight failed on bedrock');
    expect(postSuiteToSlack).not.toHaveBeenCalled();
  });

  test('a failed preflight still records trajectories, opened after the preflight and moved next to the results', async () => {
    vi.mocked(preflightModels).mockRejectedValue(new Error('Model preflight failed on bedrock'));
    vi.mocked(finishTrajectories).mockReturnValue('/dev/null/run.trajectories');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'table').mockImplementation(() => {});
    await runSuite(project(), chatOnly);
    expect(vi.mocked(preflightModels).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(startTrajectories).mock.invocationCallOrder[0]);
    expect(finishTrajectories).toHaveBeenCalledExactlyOnceWith('/dev/null/run.json');
    // The last two arguments only: #441 inserts the eval pack ahead of them.
    expect(postSuiteToSlack).toHaveBeenCalledOnce();
    expect(vi.mocked(postSuiteToSlack).mock.calls[0].slice(-2)).toEqual([[], 'Model preflight failed on bedrock']);
    expect(process.exitCode).toBe(1);
  });

  test('a failed preflight and a teardown that throws before the results are written keep the trajectories, then alert Slack with both', async () => {
    vi.mocked(preflightModels).mockRejectedValue(new Error('Model preflight failed on bedrock'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(writeResults).mockClear();
    vi.mocked(readCollected).mockImplementation(() => {
      throw new SyntaxError('Unexpected end of JSON input');
    });
    const teardown = await globalSetup(project());
    expect(startTrajectories).toHaveBeenCalledOnce();
    await expect(teardown()).rejects.toThrow('Unexpected end of JSON input');
    expect(writeResults).not.toHaveBeenCalled();
    // No results file to move them next to: the staging directory stays where it is.
    expect(finishTrajectories).not.toHaveBeenCalled();
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith('Model preflight failed on bedrock\nEval teardown failed: Unexpected end of JSON input');
    expect(process.exitCode).toBe(1);
  });

  test('a teardown that throws after the results are written has already moved the trajectories next to them', async () => {
    vi.mocked(preflightModels).mockRejectedValue(new Error('Model preflight failed on bedrock'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(finishTrajectories).mockReturnValue('/dev/null/run.trajectories');
    vi.mocked(printSummary).mockImplementationOnce(() => {
      throw new Error('summary broke');
    });
    const teardown = await globalSetup(project());
    vi.mocked(readCollected).mockReturnValue(chatOnly);
    await expect(teardown()).rejects.toThrow('summary broke');
    expect(finishTrajectories).toHaveBeenCalledExactlyOnceWith('/dev/null/run.json');
    expect(vi.mocked(writeResults).mock.invocationCallOrder.at(-1)).toBeLessThan(vi.mocked(finishTrajectories).mock.invocationCallOrder[0]);
    expect(vi.mocked(finishTrajectories).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(printSummary).mock.invocationCallOrder.at(-1)!);
    expect(postSuiteToSlack).not.toHaveBeenCalled();
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith('Model preflight failed on bedrock\nEval teardown failed: summary broke');
    expect(process.exitCode).toBe(1);
  });

  test('trajectories that cannot be moved, in a teardown that then fails, still alert Slack and rethrow the teardown error', async () => {
    vi.mocked(preflightModels).mockRejectedValue(new Error('Model preflight failed on bedrock'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(finishTrajectories).mockImplementation(() => {
      throw new Error('EACCES');
    });
    vi.mocked(printSummary).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const teardown = await globalSetup(project());
    vi.mocked(readCollected).mockReturnValue(chatOnly);
    await expect(teardown()).rejects.toThrow('boom');
    expect(String(warn.mock.calls.at(-1)?.[0])).toContain('could not move the trajectories');
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith('Model preflight failed on bedrock\nEval teardown failed: boom');
  });

  test('a failed preflight with no case recorded drops the trajectories and posts the run alert', async () => {
    vi.mocked(preflightModels).mockRejectedValue(new Error('Model preflight failed on bedrock'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await runSuite(project(), []);
    expect(finishTrajectories).toHaveBeenCalledExactlyOnceWith(null);
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith('No eval cases recorded.\nModel preflight failed on bedrock');
  });
});

describe('globalSetup: the eval pack', () => {
  beforeEach(() => {
    vi.mocked(preflightModels).mockReset();
    vi.mocked(checkSelfContainedPack).mockReset();
    vi.mocked(loadBaseline).mockReset().mockReturnValue(null);
    resolveLlm.mockReset().mockReturnValue(ENV_LLM);
    poolEnd.mockClear();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'table').mockImplementation(() => {});
    process.exitCode = undefined;
  });
  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  test('a pack that is not self-contained: the pack check does not run', async () => {
    await runSuite(project(), [c('a')]);
    expect(checkSelfContainedPack).not.toHaveBeenCalled();
  });

  test("a pack's run is diffed against the baseline in that pack", async () => {
    await runSuite(project(), [c('a')]);
    expect(loadBaseline).toHaveBeenCalledWith('/app/packs/example/evals/baseline.json');
  });

  test("a self-contained pack is checked against the saved org config and the warehouse's connection test", async () => {
    await runSuite(project({}, ACME), [c('a')]);
    expect(checkSelfContainedPack).toHaveBeenCalledWith(ACME, expect.objectContaining({ latestVersion: expect.any(Function), testConnection: expect.any(Function) }));
  });

  test('a self-contained pack is checked before the model preflight', async () => {
    await runSuite(project({}, ACME), [c('a')]);
    expect(vi.mocked(checkSelfContainedPack).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(preflightModels).mock.invocationCallOrder[0]);
  });

  test("a self-contained pack's run is diffed against the pack's baseline", async () => {
    await runSuite(project({}, ACME), [c('a')]);
    expect(loadBaseline).toHaveBeenCalledWith('/app/packs/acme/evals/baseline.json');
  });

  test('an unreachable warehouse aborts setup before the model preflight', async () => {
    vi.mocked(checkSelfContainedPack).mockRejectedValue(new Error('[eval] packs/acme/evals: the warehouse (ACME_FREIGHT) is unreachable'));
    await expect(globalSetup(project({}, ACME))).rejects.toThrow('the warehouse (ACME_FREIGHT) is unreachable');
    expect(preflightModels).not.toHaveBeenCalled();
  });

  test("a self-contained pack whose model preflight fails still runs, and Slack gets the reason", async () => {
    vi.mocked(postSuiteToSlack).mockReset();
    vi.mocked(preflightModels).mockRejectedValue(new Error('Model claude-x did not answer'));
    await runSuite(project({}, ACME), [c('a')]);
    expect(process.exitCode).toBe(1);
    expect(postSuiteToSlack).toHaveBeenCalledWith(expect.anything(), ACME, expect.anything(), 'Model claude-x did not answer');
  });

  test('an unreachable warehouse tells Slack before setup aborts', async () => {
    vi.mocked(postRunFailureToSlack).mockReset();
    vi.mocked(checkSelfContainedPack).mockRejectedValue(new Error('[eval] packs/acme/evals: the warehouse (ACME_FREIGHT) is unreachable'));
    await expect(globalSetup(project({}, ACME))).rejects.toThrow();
    expect(postRunFailureToSlack).toHaveBeenCalledExactlyOnceWith('[eval] packs/acme/evals: the warehouse (ACME_FREIGHT) is unreachable');
  });

  test('an unreachable warehouse still closes the pool', async () => {
    vi.mocked(checkSelfContainedPack).mockRejectedValue(new Error('[eval] packs/acme/evals: the warehouse (ACME_FREIGHT) is unreachable'));
    await expect(globalSetup(project({}, ACME))).rejects.toThrow();
    expect(poolEnd).toHaveBeenCalledTimes(1);
  });
});
