import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postMessage } from '@/lib/slack/client';
import { buildSuiteResult, kpiTally, printSummary } from './report';
import { postSuiteToSlack } from './slack-report';
import type { CaseResult, GradeResult } from './types';

vi.mock('@/lib/slack/client', () => ({ postMessage: vi.fn() }));

// KPI results are reported apart from the overall score: per case in the
// console table, and as a suite tally in the console and Slack.
function c(id: string, kpiChecks?: boolean[]): CaseResult {
  const grades: GradeResult[] = [{ dimension: 'data_quality', score: 0.8, checks: [] }];
  if (kpiChecks) {
    grades.push({
      dimension: 'kpi',
      score: kpiChecks.filter(Boolean).length / kpiChecks.length,
      checks: kpiChecks.map((passed, i) => ({ name: `kpi ${i}`, passed })),
    });
  }
  return {
    caseId: id, mode: 'dashboard', weight: 1, passThreshold: 0.7, status: 'completed', overall: 0.9, passed: true,
    grades, toolCalls: [], durationMs: 1, tokens: { input: 0, output: 0 }, judgeTokens: { input: 0, output: 0 },
  };
}

const PACK = { dir: '/app/packs/acme/evals', label: 'packs/acme/evals' };

describe('KPI reporting', () => {
  beforeEach(() => {
    vi.mocked(postMessage).mockReset().mockResolvedValue(undefined as never);
    vi.stubEnv('SLACK_EVAL_CHANNEL', 'C-test');
    vi.stubEnv('SLACK_BOT_TOKEN', 'xoxb-eval');
    vi.stubEnv('EVAL_ENVIRONMENT', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('tallies KPI checks across cases, null when none grades one', () => {
    expect(kpiTally([c('a', [true, false]), c('b', [true]), c('c')])).toEqual({ passed: 2, total: 3 });
    expect(kpiTally([c('c')])).toBeNull();
  });

  it('shows a kpi column per case and the tally in the console', () => {
    const table = vi.spyOn(console, 'table').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    printSummary(buildSuiteResult([c('a', [true, false]), c('c')], '', 0), null);
    const rows = table.mock.calls[0][0] as { case: string; kpi: string }[];
    expect(rows.map((r) => [r.case, r.kpi])).toEqual([['a', '1/2'], ['c', '—']]);
    expect(log.mock.calls.map((a) => String(a[0]))).toContain('KPIs — 1/2 within tolerance of the reference');
  });

  it('adds the tally to the Slack summary only when a case grades KPIs', async () => {
    const summaryOf = () => (vi.mocked(postMessage).mock.calls.at(-1)![1] as unknown as { blocks: { text: { text: string } }[] }).blocks[1].text.text;
    await postSuiteToSlack(buildSuiteResult([c('a', [true]), c('b', [false])], '', 0), PACK);
    expect(summaryOf()).toContain('*KPIs:* 1/2 within tolerance of the reference');
    await postSuiteToSlack(buildSuiteResult([c('c')], '', 0), PACK);
    expect(summaryOf()).not.toContain('KPIs');
  });
});
