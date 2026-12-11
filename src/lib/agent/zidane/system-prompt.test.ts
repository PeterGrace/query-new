import { describe, expect, it } from 'vitest';
import { SYSTEM_PROMPT_BOUNDARY, renderSystemForWire, splitSystemPrompt } from 'zidane/prompt';
import { composeSystemPrompt } from './system-prompt';

const MODE_PROMPT = '# Dashboard agent\n\nRules.';
const STATE = '<dashboard_state>\nid: d1\n</dashboard_state>';
const PARTICIPANTS = '---\n\nThis is a collaborative analysis session with multiple participants:\n- a@example.com (Owner)';

describe('composeSystemPrompt', () => {
  it('returns the mode prompt unchanged when nothing varies', () => {
    expect(composeSystemPrompt(MODE_PROMPT, [])).toBe(MODE_PROMPT);
    expect(composeSystemPrompt(MODE_PROMPT, ['', '  '])).toBe(MODE_PROMPT);
  });

  it('keeps the mode prompt as the cached half and the varying text after one boundary', () => {
    const system = composeSystemPrompt(MODE_PROMPT, [STATE, PARTICIPANTS]);
    expect(system.split(SYSTEM_PROMPT_BOUNDARY)).toHaveLength(2);
    const { static: fixed, dynamic } = splitSystemPrompt(system);
    expect(fixed).toBe(MODE_PROMPT);
    expect(dynamic).toBe(`${STATE}\n\n${PARTICIPANTS}`);
  });

  it('sends the model the same text as joining with blank lines', () => {
    const system = composeSystemPrompt(MODE_PROMPT, [STATE, `\n\n${PARTICIPANTS}`]);
    expect(renderSystemForWire(system)).toBe(`${MODE_PROMPT}\n\n${STATE}\n\n${PARTICIPANTS}`);
  });

  it('gives two runs with different varying text the same cached half', () => {
    const a = splitSystemPrompt(composeSystemPrompt(MODE_PROMPT, [STATE])).static;
    const b = splitSystemPrompt(composeSystemPrompt(MODE_PROMPT, ['<dashboard_state>\nid: d2\n</dashboard_state>'])).static;
    expect(a).toBe(b);
  });
});
