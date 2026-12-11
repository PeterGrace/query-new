import { describe, expect, it, vi } from 'vitest';
import { renderMessageHast } from '@/lib/markdown/message-markdown';
import { answerOutline, conversationContents } from './answer-outline';

vi.mock('@/lib/markdown/message-markdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/markdown/message-markdown')>();
  return { ...actual, renderMessageHast: vi.fn(actual.renderMessageHast) };
});

describe('answerOutline', () => {
  it('takes the opening title and every section, as they read', () => {
    const md = '# What we **found**\n\n**Headline:** up 4%.\n\n## I. Summary\nx\n\n### Detail\n\n## II. **Retention** by [plan](https://x.y) ##';
    expect(answerOutline(md)).toEqual({ title: 'What we found', sections: ['I. Summary', 'II. Retention by plan'] });
  });

  it('has no title unless the answer opens with one', () => {
    expect(answerOutline('Total ARR is $7.3M.')).toEqual({ title: null, sections: [] });
    expect(answerOutline('Intro\n\n# Later').title).toBeNull();
  });

  it('keeps a # that ends the title, dropping only a spaced closing run', () => {
    expect(answerOutline('# Spend on C#').title).toBe('Spend on C#');
    expect(answerOutline('# Spend ##').title).toBe('Spend');
  });

  // Each heading form the renderer draws as an h2 is a section, or the jumps count one the list doesn't.
  it('counts indented, setext and raw HTML sections', () => {
    expect(answerOutline('  ## First\n\nSecond\n------\n\n<h2>Third</h2>\n\n## Fourth').sections).toEqual(['First', 'Second', 'Third', 'Fourth']);
  });

  it('reads code fences as the renderer does, a longer fence holding a shorter one', () => {
    expect(answerOutline('```\n## not one\n```\n\n## One').sections).toEqual(['One']);
    expect(answerOutline('````md\n```\n## Example\n```\n````\n\n## Real').sections).toEqual(['Real']);
    expect(answerOutline('~~~\n```\n## inside\n~~~\n\n## After').sections).toEqual(['After']);
  });
});

describe('conversationContents', () => {
  const user = (content: string, steerStatus?: 'injected' | 'requeued') => ({ role: 'user' as const, content, steerStatus });
  const answer = (content: string) => ({ role: 'assistant' as const, content });
  const contents = (messages: Parameters<typeof conversationContents>[0]) => conversationContents(messages, { sqlAsPills: true });

  it('numbers the answers as the chat does, each under its title with its sections', () => {
    expect(contents([
      user('How is revenue?'),
      answer('# Revenue up 4%\n\nLead\n\n## I. Summary\n\n## II. Drivers'),
      user('And churn?'),
      answer('# Churn by plan\n\nFlat.'),
    ])).toEqual([
      { number: 1, label: 'Revenue up 4%', sections: ['I. Summary', 'II. Drivers'] },
      { number: 2, label: 'Churn by plan', sections: [] },
    ]);
  });

  it('labels an untitled answer by the question it answers, not a note added mid-run', () => {
    const entries = contents([
      user('Which region grew fastest?\nUse last quarter.'),
      user('also split by plan', 'injected'),
      answer('EMEA, by 12%.'),
      answer(''),
    ]);
    expect(entries.map((e) => e.label)).toEqual(['Which region grew fastest?', 'Which region grew fastest?']);
  });

  it('takes a note requeued as a run of its own as the question, as useChat does', () => {
    const entries = contents([user('Which region grew fastest?'), answer('EMEA.'), user('Now by plan', 'requeued'), answer('Pro.')]);
    expect(entries.map((e) => e.label)).toEqual(['Which region grew fastest?', 'Now by plan']);
  });

  it('lists the sections a finished answer shows, after its repeats are dropped', () => {
    const md = '# Revenue\n\nLead text for the answer.\n\n## Summary\n\nOne.\n\n## Summary\n\nTwo.\n\n## Details\n\nThree.';
    expect(contents([answer(md)])[0].sections).toEqual(['Summary', 'Details']);
    // While it streams, nothing is dropped yet, on the page or here.
    expect(contents([{ ...answer(md), isStreaming: true }])[0].sections).toEqual(['Summary', 'Summary', 'Details']);
  });

  it("doesn't let a streaming answer's chunks evict the finished answers before it", () => {
    const finished = answer('# Finished before the stream\n\n## Kept');
    contents([finished]);
    vi.mocked(renderMessageHast).mockClear();
    let text = '# Streaming past the cache\n\n';
    for (let chunk = 0; chunk < 250; chunk++) {
      text += `word${chunk} `;
      contents([finished, { ...answer(text), isStreaming: true }]);
    }
    // Only the streaming text parses each chunk; the finished answer is never evicted.
    expect(renderMessageHast).toHaveBeenCalledTimes(250);
  });

  it('parses a long history once, so a streaming update past 200 answers parses only the stream', () => {
    const history = Array.from({ length: 250 }, (_, i) => answer(`# Answer ${i}\n\n## Section ${i}`));
    contents(history);
    vi.mocked(renderMessageHast).mockClear();
    contents([...history, { ...answer('# Stream'), isStreaming: true }]);
    contents([...history, { ...answer('# Stream on'), isStreaming: true }]);
    expect(renderMessageHast).toHaveBeenCalledTimes(2);
  });

  it('outlines a message again when the text it shows changes', () => {
    const reply = answer('# Revenue\n\n## Summary\n\n<details>\n<summary>View SQL Query</summary>\n\n## Not a pill\n\n</details>');
    expect(conversationContents([reply], { sqlAsPills: true })[0].sections).toEqual(['Summary']);
    expect(conversationContents([reply], { sqlAsPills: false })[0].sections).toEqual(['Summary', 'Not a pill']);
  });

  it('falls back to the answer number with no question to show', () => {
    expect(contents([answer('Hello.')])[0].label).toBe('Answer 1');
  });
});
