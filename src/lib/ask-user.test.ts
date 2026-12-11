import { describe, expect, it } from 'vitest';
import {
  ASK_USER_MARKER,
  AUTO_ACCEPT_MS,
  autoAcceptRemainingMs,
  composeAskUserContent,
  defaultAnswers,
  formatAnswersMessage,
  parseAskUserInput,
  resolveAutoAcceptMs,
  stripAskUserCopy,
  type AskUserInput,
} from './ask-user';

const clarify: AskUserInput = {
  kind: 'clarify',
  questions: [
    {
      id: 'intent',
      question: 'What do you want to know about ARR?',
      options: [
        { label: 'Definition', description: 'How ARR is calculated here' },
        { label: 'Current total', recommended: true },
        { label: 'Trend' },
      ],
    },
    {
      id: 'segment',
      question: 'Which segments?',
      multi_select: true,
      options: [{ label: 'Enterprise' }, { label: 'Pro' }],
    },
  ],
};

const plan: AskUserInput = {
  kind: 'confirm_plan',
  plan: { summary: 'A revenue dashboard with an ARR KPI and a monthly trend.', steps: ['ARR KPI', 'Monthly ARR line'] },
  assumptions: ['ARR from CUBE_KPI_DAILY', 'Last 12 months'],
  questions: [],
};

describe('parseAskUserInput', () => {
  it('accepts a clarify call and defaults questions', () => {
    expect(parseAskUserInput(clarify).ok).toBe(true);
    const r = parseAskUserInput({ kind: 'confirm_plan', plan: { summary: 'x' } });
    expect(r.ok && r.value.questions).toEqual([]);
  });

  it('rejects clarify without questions and confirm_plan without a summary', () => {
    expect(parseAskUserInput({ kind: 'clarify', questions: [] }).ok).toBe(false);
    expect(parseAskUserInput({ kind: 'confirm_plan' }).ok).toBe(false);
  });

  it('rejects two recommended options, too few options, and duplicate ids', () => {
    const twoRec = { kind: 'clarify', questions: [{ id: 'a', question: 'q?', options: [{ label: 'x', recommended: true }, { label: 'y', recommended: true }] }] };
    const oneOpt = { kind: 'clarify', questions: [{ id: 'a', question: 'q?', options: [{ label: 'x' }] }] };
    const dupIds = { kind: 'clarify', questions: [clarify.questions[0], clarify.questions[0]] };
    for (const input of [twoRec, oneOpt, dupIds]) {
      const r = parseAskUserInput(input);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/^Invalid ask_user input/);
    }
  });
});

describe('message content', () => {
  it('keeps the intro, marks the question copy, and the UI strips it', () => {
    const content = composeAskUserContent('A couple of questions first.', clarify);
    expect(content.startsWith('A couple of questions first.')).toBe(true);
    expect(content).toContain(ASK_USER_MARKER);
    expect(content).toContain('- Current total (recommended)');
    expect(content).toContain('(choose any)');
    expect(stripAskUserCopy(content)).toBe('A couple of questions first.');
  });

  it('falls back to a lead line when the agent wrote none', () => {
    expect(stripAskUserCopy(composeAskUserContent('', plan))).toMatch(/Before I build/);
    expect(composeAskUserContent(null, plan)).toContain('**Proposed plan:**');
  });

  it('leaves content without the marker alone', () => {
    expect(stripAskUserCopy('plain answer')).toBe('plain answer');
  });
});

describe('answers', () => {
  it('pre-selects the recommended option', () => {
    expect(defaultAnswers(clarify)).toEqual({ intent: { selected: ['Current total'] }, segment: { selected: [] } });
  });

  it('formats clicked and typed answers', () => {
    const text = formatAnswersMessage(clarify, {
      answers: { intent: { selected: ['Trend'] }, segment: { selected: ['Enterprise', 'Pro'], other: 'Teams' } },
    });
    expect(text).toBe(
      [
        'Answers to your questions:',
        '- What do you want to know about ARR? → Trend',
        '- Which segments? → Enterprise, Pro, Teams',
      ].join('\n'),
    );
  });

  it('approves a plan, or asks for a revision with corrections', () => {
    expect(formatAnswersMessage(plan, { answers: {}, approved: true })).toBe('Plan approved — go ahead and build it.');
    const corrected = formatAnswersMessage(plan, { answers: {}, approved: true, corrections: { 1: 'Last 24 months' } });
    expect(corrected).toContain('"Last 12 months" is wrong → Last 24 months');
    expect(corrected).toContain('Go ahead and build it with these changes.');
    const revise = formatAnswersMessage(plan, { answers: {}, approved: false, note: 'Add NRR too' });
    expect(revise).toContain('Add NRR too');
    expect(revise).toContain('confirm with me again before building');
  });
});

describe('auto-accept', () => {
  const asked = Date.parse('2026-10-22T10:00:00.000Z');
  const q = { ...clarify, id: 'call_1', asked_at: new Date(asked).toISOString() };

  it('counts down from when the agent asked', () => {
    expect(autoAcceptRemainingMs(q, asked)).toBe(AUTO_ACCEPT_MS);
    expect(autoAcceptRemainingMs(q, asked + 45_000)).toBe(15_000);
  });

  it('does not apply once expired, without a timestamp, or with a future clock skew beyond the window', () => {
    expect(autoAcceptRemainingMs(q, asked + AUTO_ACCEPT_MS)).toBeNull();
    expect(autoAcceptRemainingMs({ ...clarify, id: 'old' }, asked)).toBeNull();
    expect(autoAcceptRemainingMs({ ...q, asked_at: 'garbage' }, asked)).toBeNull();
    expect(autoAcceptRemainingMs(q, asked - 30_000)).toBe(AUTO_ACCEPT_MS);
  });

  it('reads the window from ASK_USER_AUTO_ACCEPT_MS, falling back to the default', () => {
    expect(resolveAutoAcceptMs('1000')).toBe(1000);
    for (const bad of [undefined, '', 'soon', '0', '-5']) expect(resolveAutoAcceptMs(bad)).toBe(AUTO_ACCEPT_MS);
  });

  it('uses the window stamped on the ask', () => {
    const short = { ...q, auto_accept_ms: 1000 };
    expect(autoAcceptRemainingMs(short, asked)).toBe(1000);
    expect(autoAcceptRemainingMs(short, asked + 1000)).toBeNull();
    expect(formatAnswersMessage(short, { answers: {}, approved: true, autoAccepted: true })).toContain('within 1 seconds');
  });

  it('says in the answer message that the recommendations were auto-accepted', () => {
    const text = formatAnswersMessage(plan, { answers: {}, approved: true, autoAccepted: true });
    expect(text).toBe(
      ['(No response within 60 seconds — your recommended answers were accepted.)', '', 'Plan approved — go ahead and build it.'].join('\n'),
    );
  });
});
