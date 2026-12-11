import { describe, it, expect } from 'vitest';
import { evalModes, expandModes, mirrorToDashboard, withMustNotCall } from './modes';
import type { EvalCase } from './types';

const chatCase: EvalCase = {
  id: 'c1',
  mode: 'analytics',
  prompt: 'What is ARR?',
  expectTools: { mustCall: ['get_metrics_docs'], mustNotCall: ['create_data_team_request'] },
  judgeRubric: 'Report ARR.',
  passThreshold: 0.8,
};

describe('evalModes', () => {
  it('defaults to chat only', () => {
    expect(evalModes(undefined)).toEqual(['analytics']);
    expect(evalModes('  ')).toEqual(['analytics']);
  });
  it('parses and dedupes a CSV', () => {
    expect(evalModes('analytics, Dashboard,dashboard')).toEqual(['analytics', 'dashboard']);
  });
  it('rejects unknown modes loudly', () => {
    expect(() => evalModes('chat,builder')).toThrow(/EVAL_MODES/);
  });
});

describe('mirrorToDashboard', () => {
  it('keeps the case, suffixes the id and switches the mode', () => {
    const m = mirrorToDashboard(chatCase)!;
    expect(m).toMatchObject({ id: 'c1@dashboard', mode: 'dashboard', prompt: 'What is ARR?', passThreshold: 0.8 });
    expect(m.expectTools).toEqual(chatCase.expectTools);
    expect(m.judgeRubric).toBe('Report ARR.');
  });
  it('applies overrides and appends a rubric note', () => {
    const m = mirrorToDashboard(chatCase, {
      expectTools: withMustNotCall(chatCase.expectTools, 'add_dashboard_widget'),
      rubricNote: 'No widget.',
    })!;
    expect(m.expectTools?.mustNotCall).toEqual(['create_data_team_request', 'add_dashboard_widget']);
    expect(m.expectTools?.mustCall).toEqual(['get_metrics_docs']);
    expect(m.judgeRubric).toBe('Report ARR.\n\nNo widget.');
  });
  it('returns null for an opted-out case', () => {
    expect(mirrorToDashboard(chatCase, { skip: 'n/a' })).toBeNull();
  });
});

describe('expandModes', () => {
  const items = [{ case: chatCase, enabled: true, skipReason: 'gate' }];

  it('returns the chat cases untouched by default', () => {
    expect(expandModes(items, {}, ['analytics'])).toEqual(items);
  });

  it('adds a mirror per case and keeps suite fields (e.g. gating)', () => {
    const out = expandModes(items, {}, ['analytics', 'dashboard']);
    expect(out.map((o) => o.case.id)).toEqual(['c1', 'c1@dashboard']);
    expect(out[1]).toMatchObject({ enabled: true, skipReason: 'gate' });
    expect(out[1].modeSkip).toBeUndefined();
  });

  it('registers an opted-out mirror as a skip without touching the gate reason', () => {
    const [mirror] = expandModes(items, { c1: { skip: 'no equivalent' } }, ['dashboard']);
    expect(mirror).toMatchObject({ modeSkip: 'no equivalent', skipReason: 'gate' });
    expect(mirror.case).toMatchObject({ id: 'c1@dashboard', mode: 'dashboard' });
  });
});
