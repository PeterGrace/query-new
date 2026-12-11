import { describe, expect, it } from 'vitest';
import { planPromptSection } from './prompt-section';
import { contextUpdateText, digest } from '@/lib/agent/zidane/prompt-freeze';

const plan = {
  id: 'p1',
  sessionId: 'sess',
  purpose: 'Why did ARR dip in October?',
  steps: [
    { id: 's1', title: 'Find tables', status: 'done' as const, note: 'fact_arr' },
    { id: 's2', title: 'Trend by region', status: 'in_progress' as const },
  ],
  version: 3,
  updatedBy: 'agent',
  updatedAt: '2026-11-13T00:00:00.000Z',
};

describe('planPromptSection', () => {
  it('renders the purpose and progress when the session has a plan', () => {
    const section = planPromptSection(plan);
    expect(section.kind).toBe('plan');
    expect(section.text).toContain('Purpose: Why did ARR dip in October?');
    expect(section.text).toContain('Progress: 1/2');
    expect(section.text).toContain('[~] s2: Trend by region');
  });

  it('is empty without a plan, so the prompt leaves it out', () => {
    expect(planPromptSection(null).text).toBe('');
  });

  it('reaches a frozen session as a context update, not a new system prompt', () => {
    const snapshot = { system: 'frozen', digests: { base: digest('base') } };
    const update = contextUpdateText(snapshot, { base: 'base', sections: [planPromptSection(plan)] });
    expect(update).toContain('## Working plan');
    expect(update).toContain('Purpose: Why did ARR dip in October?');
  });
});
