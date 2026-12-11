import { describe, expect, it } from 'vitest';
import {
  contextUpdateText,
  frozenSystemFor,
  reusableSnapshot,
  snapshotDigests,
  type PromptComposition,
  type PromptSnapshot,
} from './prompt-freeze';

const BASE = '# Dashboard agent\n\nRules.';

function composition(state: string, widget = '', base = BASE): PromptComposition {
  return {
    base,
    sections: [
      { kind: 'dashboard_state', label: 'Dashboard state', text: state },
      { kind: 'widget_context', label: 'Widget being edited', text: widget },
    ],
  };
}

function capture(c: PromptComposition, sdk = {}): PromptSnapshot {
  return { system: 'FROZEN SYSTEM', digests: snapshotDigests(c, sdk) };
}

describe('snapshotDigests', () => {
  it('leaves out empty sections', () => {
    const digests = snapshotDigests(composition('<state v1>'), {});
    expect(Object.keys(digests).sort()).toEqual(['base', 'section:dashboard_state']);
  });
});

describe('reusableSnapshot', () => {
  it('reuses the snapshot while the mode prompt is unchanged, whatever the sections say', () => {
    const snapshot = capture(composition('<state v1>'));
    expect(reusableSnapshot(snapshot, composition('<state v2>', '<widget>'))).toBe(snapshot);
  });

  it('drops it when the mode prompt changed (a deploy), and when there is none', () => {
    const snapshot = capture(composition('<state v1>'));
    expect(reusableSnapshot(snapshot, composition('<state v1>', '', `${BASE}\nNew rule.`))).toBeUndefined();
    expect(reusableSnapshot(undefined, composition('<state v1>'))).toBeUndefined();
  });
});

describe('frozenSystemFor', () => {
  it('sends the frozen text while the sections zidane appends are unchanged', () => {
    const snapshot = capture(composition('<state v1>'), { tools: '<searchable_tools>a</searchable_tools>' });
    expect(frozenSystemFor(snapshot, { tools: '<searchable_tools>a</searchable_tools>' })).toBe('FROZEN SYSTEM');
  });

  it('sends the fresh prompt when one of them changed, appeared or went away', () => {
    const snapshot = capture(composition('<state v1>'), { tools: 'a' });
    expect(frozenSystemFor(snapshot, { tools: 'b' })).toBeUndefined();
    expect(frozenSystemFor(snapshot, {})).toBeUndefined();
    expect(frozenSystemFor(capture(composition('<state v1>')), { skills: 'x' })).toBeUndefined();
  });
});

describe('contextUpdateText', () => {
  it('is empty when no section changed', () => {
    const c = composition('<state v1>');
    expect(contextUpdateText(capture(c), c)).toBe('');
  });

  it('restates each changed or new section in full', () => {
    const text = contextUpdateText(capture(composition('<state v1>')), composition('<state v2>', '<widget w1>'));
    expect(text).toContain('## Dashboard state\n\n<state v2>');
    expect(text).toContain('## Widget being edited\n\n<widget w1>');
    expect(text).not.toContain('<state v1>');
  });

  it('says when a section no longer applies', () => {
    const text = contextUpdateText(capture(composition('<state v1>', '<widget w1>')), composition('<state v1>'));
    expect(text).toContain('## Widget being edited\n\nNo longer applies.');
    expect(text).not.toContain('Dashboard state');
  });

  it('compares with the snapshot, so a change stays announced on later runs', () => {
    const snapshot = capture(composition('<state v1>'));
    const later = composition('<state v2>');
    expect(contextUpdateText(snapshot, later)).toBe(contextUpdateText(snapshot, later));
    expect(contextUpdateText(snapshot, later)).toContain('<state v2>');
  });
});
