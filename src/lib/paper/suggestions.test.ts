// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { paperExtensions } from './extensions';
import { listSuggestions, resolveSuggestions, suggestedByLabel } from './suggestions';

/** Accepting and rejecting query's suggestions in a real editor. */

const mark = (type: 'suggestionInsert' | 'suggestionDelete', id: string) => ({ type, attrs: { id, author: 'query', runId: null } });

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe('resolveSuggestions', () => {
  // A suggested block holding text suggestions of its own (query added a paragraph, then edited it).
  const nested = () =>
    new Editor({
      extensions: paperExtensions(),
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'b1', suggestion: { id: 's1', kind: 'insert', author: 'query', runId: null } },
            content: [
              { type: 'text', text: 'Revenue ' },
              { type: 'text', text: 'rose', marks: [mark('suggestionInsert', 's2')] },
              { type: 'text', text: 'fell', marks: [mark('suggestionDelete', 's3')] },
            ],
          },
          { type: 'paragraph', attrs: { id: 'b2' } },
        ],
      },
    });

  it('accepts the text suggestions inside a suggested block with it, in one Accept all', () => {
    editor = nested();
    expect(resolveSuggestions(editor, null, true)).toBe(true);
    expect(listSuggestions(editor.state.doc)).toEqual([]);
    const [first] = editor.getJSON().content!;
    expect(first.attrs?.suggestion ?? null).toBeNull();
    expect(first.content).toEqual([{ type: 'text', text: 'Revenue rose' }]);
  });

  it('rejects a suggested block whole, with what it holds', () => {
    editor = nested();
    expect(resolveSuggestions(editor, null, false)).toBe(true);
    expect(editor.getText()).not.toContain('Revenue');
    expect(listSuggestions(editor.state.doc)).toEqual([]);
  });
});

describe('joining a block with a suggested one', () => {
  const twoBlocks = (suggested: 'first' | 'second' | 'none') =>
    new Editor({
      extensions: paperExtensions(),
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', attrs: { id: 'b1', ...(suggested === 'first' && { suggestion: { id: 's1', kind: 'insert', author: 'query', runId: null } }) }, content: [{ type: 'text', text: 'Agent.' }] },
          { type: 'paragraph', attrs: { id: 'b2', ...(suggested === 'second' && { suggestion: { id: 's1', kind: 'insert', author: 'query', runId: null } }) }, content: [{ type: 'text', text: 'Mine.' }] },
        ],
      },
    });
  const texts = () => editor!.getJSON().content!.map((b) => b.content?.map((t) => (t as { text?: string }).text).join('') ?? '');
  // 'Agent.' is 1..7, 'Mine.' starts at 9 and ends at 14.
  const press = (pos: number | { from: number; to: number }, key: string) => {
    editor!.commands.setTextSelection(pos);
    editor!.commands.keyboardShortcut(key);
  };

  it("doesn't let Backspace pull a person's text into query's suggested block", () => {
    editor = twoBlocks('first');
    press(9, 'Backspace');
    expect(texts()).toEqual(['Agent.', 'Mine.']);
    // Rejecting it still leaves the person's paragraph.
    resolveSuggestions(editor, null, false);
    expect(texts()).toContain('Mine.');
  });

  it("doesn't let Delete pull query's suggested text into a person's block", () => {
    editor = twoBlocks('second');
    press(7, 'Delete');
    expect(texts()).toEqual(['Agent.', 'Mine.']);
  });

  // TipTap's core keymap joins on each of these too (Alt-Backspace, Ctrl-h… only on a Mac).
  it.each(['Shift-Backspace', 'Mod-Backspace'])("doesn't let %s pull a person's text into query's suggested block", (key) => {
    editor = twoBlocks('first');
    press(9, key);
    expect(texts()).toEqual(['Agent.', 'Mine.']);
  });

  it("doesn't let Mod-Delete pull query's suggested text into a person's block", () => {
    editor = twoBlocks('second');
    press(7, 'Mod-Delete');
    expect(texts()).toEqual(['Agent.', 'Mine.']);
  });

  it("doesn't join them when a selection across both is deleted, and Reject keeps the person's text", () => {
    editor = twoBlocks('first');
    // From "." to "M".
    press({ from: 6, to: 10 }, 'Backspace');
    expect(texts()).toEqual(['Agent.', 'Mine.']);
    resolveSuggestions(editor, null, false);
    expect(texts()).toContain('Mine.');
  });

  it("doesn't merge two quotes that carry different suggestions", () => {
    const quote = (text: string, suggested: boolean) => ({
      type: 'blockquote',
      attrs: suggested ? { suggestion: { id: 's1', kind: 'insert', author: 'query', runId: null } } : {},
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    });
    editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [quote('Agent.', true), quote('Mine.', false)] } });
    // In the second quote's paragraph, at its start.
    press(12, 'Backspace');
    expect(editor.getJSON().content!.filter((b) => b.type === 'blockquote').map((b) => b.content!.length)).toEqual([1, 1]);
  });

  // [Top., an empty line, query's Agent.]: no text moves, so the empty line goes and the suggestion stays as it was.
  it.each([
    ['Delete on the empty line', 7, 'Delete'],
    ['Backspace at the start of the suggested block', 9, 'Backspace'],
  ])('lets %s remove an empty line next to a suggested block', (_name, pos, key) => {
    editor = new Editor({
      extensions: paperExtensions(),
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Top.' }] },
          { type: 'paragraph' },
          { type: 'paragraph', attrs: { suggestion: { id: 's1', kind: 'insert', author: 'query', runId: null } }, content: [{ type: 'text', text: 'Agent.' }] },
        ],
      },
    });
    press(pos, key);
    expect(texts()).toEqual(['Top.', 'Agent.']);
    expect(editor.getJSON().content![1].attrs?.suggestion).toMatchObject({ id: 's1' });
  });

  const S1 = { id: 's1', kind: 'insert', author: 'query', runId: null };
  const para = (text: string, suggested: boolean) => ({ type: 'paragraph', ...(suggested && { attrs: { suggestion: S1 } }), content: [{ type: 'text', text }] });
  const startOf = (text: string) => {
    let at = -1;
    editor!.state.doc.descendants((node, pos) => {
      if (at === -1 && node.isText && node.text === text) at = pos;
    });
    return at;
  };
  // Each top-level block's text: a refused join leaves both as they were.
  const blocks = () => editor!.state.doc.children.map((b) => b.textContent);

  // TipTap's list keymap and ProseMirror's join into a quote delete the text and insert it again, in one transaction.
  describe('below or above a list or quote', () => {
    const wrapped = (type: string, text: string, suggested: boolean) => {
      const inner = para(text, false);
      const content =
        type === 'blockquote' ? [inner] : [{ type: type === 'taskList' ? 'taskItem' : 'listItem', ...(type === 'taskList' && { attrs: { checked: false } }), content: [inner] }];
      return { type, ...(suggested && { attrs: { suggestion: S1 } }), content };
    };

    it.each([
      ['bulletList', 'Backspace'],
      ['orderedList', 'Backspace'],
      ['taskList', 'Backspace'],
      ['blockquote', 'Backspace'],
      ['bulletList', 'Mod-Backspace'],
    ])("below query's suggested %s, %s at the start of a person's paragraph doesn't pull it in, and Reject keeps it", (type, key) => {
      editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [wrapped(type, 'Agent.', true), para('Mine.', false)] } });
      press(startOf('Mine.'), key);
      expect(blocks()).toEqual(['Agent.', 'Mine.']);
      resolveSuggestions(editor, null, false);
      expect(editor.getText()).toContain('Mine.');
    });

    it.each(['bulletList', 'blockquote'])("doesn't let Backspace pull query's suggested paragraph into a person's %s above it", (type) => {
      editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [wrapped(type, 'Mine.', false), para('Agent.', true)] } });
      press(startOf('Agent.'), 'Backspace');
      expect(blocks()).toEqual(['Mine.', 'Agent.']);
      expect(editor.getJSON().content![1].attrs?.suggestion).toMatchObject({ id: 's1' });
    });

    it('still joins a paragraph into a list above it when neither carries a suggestion', () => {
      editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [wrapped('bulletList', 'Agent.', false), para('Mine.', false)] } });
      press(startOf('Mine.'), 'Backspace');
      expect(blocks()[0]).toBe('Agent.Mine.');
    });
  });

  // Text that repeats query's is not text that moved.
  it("pastes over a selection across query's suggested block when the pasted text holds that block's text", () => {
    editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [para('Intro.', false), para('Revenue rose 5%.', true), para('Outro.', false)] } });
    editor.commands.setTextSelection({ from: 1, to: startOf('Revenue rose 5%.') + 'Revenue rose 5%.'.length });
    editor.view.pasteText('Intro.\n\nRevenue rose 5%. Churn fell.', new Event('paste') as ClipboardEvent);
    expect(blocks()).toEqual(['Intro.', 'Revenue rose 5%. Churn fell.', 'Outro.']);
    expect(editor.state.doc.children.map((b) => b.attrs.suggestion)).toEqual([null, null, null]);
  });

  it.each<[string, (e: Editor) => void]>([
    ['Mod-Shift-8', (e) => e.commands.keyboardShortcut('Mod-Shift-8')],
    ['Mod-Shift-7', (e) => e.commands.keyboardShortcut('Mod-Shift-7')],
    ['Mod-Shift-b', (e) => e.commands.keyboardShortcut('Mod-Shift-b')],
    ["wrapIn('callout')", (e) => e.commands.wrapIn('callout')],
  ])("%s wraps a selection across a person's blocks and query's, and Reject removes only query's", (_name, wrap) => {
    editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [para('Mine.', false), para('Agent.', true), para('Mine2.', false)] } });
    editor.commands.setTextSelection({ from: startOf('Mine.') + 1, to: startOf('Mine2.') + 2 });
    wrap(editor);
    expect(blocks()[0]).toBe('Mine.Agent.Mine2.');
    const suggested: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.attrs.suggestion) suggested.push(node.textContent);
    });
    expect(suggested).toEqual(['Agent.']);
    resolveSuggestions(editor, null, false);
    expect(blocks()[0]).toBe('Mine.Mine2.');
  });

  // A person's container that starts with query's nested suggested paragraph: the person's lines after it must not go under query's container.
  describe("a person's container that starts with query's suggested paragraph", () => {
    const S2 = { id: 's2', kind: 'insert', author: 'query', runId: null };
    const ownWithAgent = (type: 'blockquote' | 'bulletList') => {
      const content = [{ type: 'paragraph', attrs: { suggestion: S2 }, content: [{ type: 'text', text: 'Revenue rose 5%.' }] }, para('My note.', false)];
      return type === 'blockquote' ? { type, content } : { type, content: [{ type: 'listItem', content }] };
    };
    const agentContainer = (type: 'callout' | 'blockquote' | 'bulletList') => {
      const inner = [para('Key finding.', false)];
      return { type, attrs: { suggestion: S1 }, content: type === 'bulletList' ? [{ type: 'listItem', content: inner }] : inner };
    };

    it.each<['callout' | 'blockquote' | 'bulletList', string, 'blockquote' | 'bulletList', 'start' | 'end', string]>([
      ['callout', 'Backspace at the start of the quote', 'blockquote', 'start', 'Backspace'],
      ['callout', 'Delete at the end of the callout', 'blockquote', 'end', 'Delete'],
      ['blockquote', 'Backspace at the start of the quote below', 'blockquote', 'start', 'Backspace'],
      ['bulletList', 'Delete at the end of its item', 'bulletList', 'end', 'Delete'],
    ])("below query's suggested %s: %s doesn't merge them, and Reject keeps the person's text", (above, _name, below, at, key) => {
      editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [agentContainer(above), ownWithAgent(below)] } });
      press(at === 'start' ? startOf('Revenue rose 5%.') : startOf('Key finding.') + 'Key finding.'.length, key);
      expect(blocks()).toEqual(['Key finding.', 'Revenue rose 5%.My note.', '']);
      resolveSuggestions(editor, null, false);
      expect(editor.getText()).toContain('My note.');
    });

    it("after Mod-Shift-b over query's paragraph and a person's, Backspace doesn't merge the new quote into query's quote above", () => {
      editor = new Editor({
        extensions: paperExtensions(),
        content: { type: 'doc', content: [agentContainer('blockquote'), { type: 'paragraph', attrs: { suggestion: S2 }, content: [{ type: 'text', text: 'Revenue rose 5%.' }] }, para('My note.', false)] },
      });
      editor.commands.setTextSelection({ from: startOf('Revenue rose 5%.') + 1, to: startOf('My note.') + 2 });
      editor.commands.keyboardShortcut('Mod-Shift-b');
      // The editor keeps an empty paragraph at the end.
      expect(blocks()).toEqual(['Key finding.', 'Revenue rose 5%.My note.', '']);
      press(startOf('Revenue rose 5%.'), 'Backspace');
      expect(blocks()).toEqual(['Key finding.', 'Revenue rose 5%.My note.', '']);
      resolveSuggestions(editor, null, false);
      expect(editor.getText()).toContain('My note.');
    });
  });

  // Each textblock's text, in document order: a join inside one top-level block leaves the top-level texts as they were.
  const lines = () => {
    const out: string[] = [];
    editor!.state.doc.descendants((node) => {
      if (node.isTextblock) out.push(node.textContent);
    });
    return out;
  };

  // query's rewrite: a suggested new callout, quote or list next to the person's paragraph it suggests deleting (edit.ts:189).
  describe("a person's paragraph that query suggests deleting, below query's suggested container", () => {
    const DEL = { id: 's2', kind: 'delete', author: 'query', runId: null };
    const own = { type: 'paragraph', attrs: { suggestion: DEL }, content: [{ type: 'text', text: 'Keep my note.' }] };
    const agentContainer = (type: string) => {
      const inner = [para('Agent.', false)];
      return { type, attrs: { suggestion: S1 }, content: type === 'bulletList' ? [{ type: 'listItem', content: inner }] : inner };
    };

    it.each([
      ['callout', 'Backspace at the start of the paragraph', 'start', 'Backspace'],
      ['callout', 'Delete at the end of the callout', 'end', 'Delete'],
      ['blockquote', 'Delete at the end of the quote', 'end', 'Delete'],
      ['bulletList', 'Delete at the end of the list', 'end', 'Delete'],
    ])("below query's suggested %s: %s doesn't pull it in, and Reject keeps it", (above, _name, at, key) => {
      editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [agentContainer(above), own] } });
      press(at === 'start' ? startOf('Keep my note.') : startOf('Agent.') + 'Agent.'.length, key);
      expect(blocks()).toEqual(['Agent.', 'Keep my note.']);
      resolveSuggestions(editor, null, false);
      expect(editor.getText()).toContain('Keep my note.');
    });

    it("after Mod-Shift-b on the person's paragraph, Backspace doesn't merge its quote into query's", () => {
      editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [agentContainer('blockquote'), own] } });
      press(startOf('Keep my note.') + 1, 'Mod-Shift-b');
      press(startOf('Keep my note.'), 'Backspace');
      resolveSuggestions(editor, null, false);
      expect(editor.getText()).toContain('Keep my note.');
    });
  });

  // After a wrap, query's suggested paragraph and a person's sit in one top-level block.
  it.each<[string, string, string, 'start' | 'end', (e: Editor) => void]>([
    ['Mod-Shift-8', 'Backspace', 'Mine2.', 'start', (e) => e.commands.keyboardShortcut('Mod-Shift-8')],
    ['Mod-Shift-7', 'Backspace', 'Mine2.', 'start', (e) => e.commands.keyboardShortcut('Mod-Shift-7')],
    ["wrapIn('callout')", 'Backspace', 'Mine2.', 'start', (e) => e.commands.wrapIn('callout')],
    ["wrapIn('callout')", 'Backspace', 'Agent.', 'start', (e) => e.commands.wrapIn('callout')],
    ['Mod-Shift-b', 'Delete', 'Mine.', 'end', (e) => e.commands.keyboardShortcut('Mod-Shift-b')],
  ])("after %s over a person's paragraphs and query's, %s at %s %s doesn't join two of them, and Reject removes only query's", (_name, key, text, at, wrap) => {
    editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [para('Mine.', false), para('Agent.', true), para('Mine2.', false)] } });
    editor.commands.setTextSelection({ from: startOf('Mine.') + 1, to: startOf('Mine2.') + 2 });
    wrap(editor);
    press(at === 'start' ? startOf(text) : startOf(text) + text.length, key);
    expect(lines().slice(0, 3)).toEqual(['Mine.', 'Agent.', 'Mine2.']);
    resolveSuggestions(editor, null, false);
    expect(blocks()[0]).toBe('Mine.Mine2.');
  });

  // ProseMirror keeps the textblock a selection starts in: typed over from the start of query's paragraph, the person's rest would take its suggestion.
  it.each<[string, string, (e: Editor) => void]>([
    ['Mod-Shift-8', 'typing', (e) => e.commands.keyboardShortcut('Mod-Shift-8')],
    ['Mod-Shift-7', 'typing', (e) => e.commands.keyboardShortcut('Mod-Shift-7')],
    ['Mod-Shift-b', 'typing', (e) => e.commands.keyboardShortcut('Mod-Shift-b')],
    ["wrapIn('callout')", 'typing', (e) => e.commands.wrapIn('callout')],
    ['Mod-Shift-8', 'a paste', (e) => e.commands.keyboardShortcut('Mod-Shift-8')],
  ])("after %s over a person's paragraphs and query's, %s over a selection from the start of query's into the person's doesn't merge them", (_name, input, wrap) => {
    editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [para('Mine.', false), para('Agent.', true), para('Mine2.', false)] } });
    editor.commands.setTextSelection({ from: startOf('Mine.') + 1, to: startOf('Mine2.') + 2 });
    wrap(editor);
    editor.commands.setTextSelection({ from: startOf('Agent.'), to: startOf('Mine2.') + 2 });
    if (input === 'typing') editor.commands.insertContent('7');
    else editor.view.pasteText('7', new Event('paste') as ClipboardEvent);
    expect(lines().slice(0, 3)).toEqual(['Mine.', 'Agent.', 'Mine2.']);
    resolveSuggestions(editor, null, false);
    expect(blocks()[0]).toBe('Mine.Mine2.');
  });

  // The other way, the textblock the selection starts in is a person's: typed over into query's paragraph, query's rest would land in it, out of its suggestion.
  it.each<[string, (e: Editor) => void]>([
    ['Mod-Shift-8', (e) => e.commands.keyboardShortcut('Mod-Shift-8')],
    ['Mod-Shift-b', (e) => e.commands.keyboardShortcut('Mod-Shift-b')],
    ["wrapIn('callout')", (e) => e.commands.wrapIn('callout')],
  ])("after %s over a person's paragraphs and query's, typing over a selection from the start of the person's into query's doesn't merge them", (_name, wrap) => {
    editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [para('Mine.', false), para('Agent.', true), para('Mine2.', false)] } });
    editor.commands.setTextSelection({ from: startOf('Mine.') + 1, to: startOf('Mine2.') + 2 });
    wrap(editor);
    editor.commands.setTextSelection({ from: startOf('Mine.'), to: startOf('Agent.') + 3 });
    editor.commands.insertContent('7');
    expect(lines().slice(0, 3)).toEqual(['Mine.', 'Agent.', 'Mine2.']);
    resolveSuggestions(editor, null, false);
    expect(blocks()[0]).toBe('Mine.Mine2.');
  });

  // A selection that ends at the end of a textblock at another depth is one ReplaceAroundStep whose second range starts where the first emptied that textblock: nothing merges.
  describe("a selection between a person's paragraph and the end of query's suggested list item, quote or callout", () => {
    const agentContainer = (type: string) => {
      const inner = [para('AGENT', false)];
      return { type, attrs: { suggestion: S1 }, content: type === 'bulletList' ? [{ type: 'listItem', content: inner }] : inner };
    };
    const edits: Array<[string, (e: Editor) => void, string]> = [
      ['Backspace', (e) => e.commands.keyboardShortcut('Backspace'), ''],
      ['Delete', (e) => e.commands.keyboardShortcut('Delete'), ''],
      ['typing', (e) => e.commands.insertContent('7'), '7'],
      ['a paste', (e) => e.view.pasteText('7', new Event('paste') as ClipboardEvent), '7'],
    ];
    const cases = ['bulletList', 'blockquote', 'callout'].flatMap((type) => edits.map(([name, edit, typed]) => [type, name, edit, typed] as const));

    it.each(cases)("from the person's paragraph into query's suggested %s, %s goes through", (type, _name, edit, typed) => {
      editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [para('Mine.', false), agentContainer(type), para('After.', false)] } });
      editor.commands.setTextSelection({ from: startOf('Mine.') + 2, to: startOf('AGENT') + 'AGENT'.length });
      edit(editor);
      expect(blocks()).toEqual([`Mi${typed}`, 'After.']);
      resolveSuggestions(editor, null, false);
      expect(blocks()).toEqual([`Mi${typed}`, 'After.']);
    });

    it.each(cases)("from query's suggested %s into the person's paragraph below, %s goes through", (type, _name, edit, typed) => {
      editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [agentContainer(type), para('Mine.', false), para('After.', false)] } });
      editor.commands.setTextSelection({ from: startOf('AGENT') + 2, to: startOf('Mine.') + 'Mine.'.length });
      edit(editor);
      expect(blocks()).toEqual([`AG${typed}`, 'After.']);
      expect(editor.state.doc.child(0).attrs.suggestion).toMatchObject({ id: 's1' });
    });
  });

  // After Mod-Shift-b over query's suggested callout and a person's quote, both sit in one new quote.
  it.each<[string, (e: Editor) => void]>([
    ['Backspace at the start of the person\'s paragraph', () => press(startOf('alpha'), 'Backspace')],
    ['Delete at the end of query\'s', () => press(startOf('MIKE') + 'MIKE'.length, 'Delete')],
    ['a two-paragraph paste across both', (e) => {
      e.commands.setTextSelection({ from: startOf('MIKE') + 2, to: startOf('alpha') + 2 });
      e.view.pasteText('77\n\n77', new Event('paste') as ClipboardEvent);
    }],
  ])("after Mod-Shift-b over query's suggested callout and a person's quote, %s doesn't move the person's text into the callout", (_name, edit) => {
    editor = new Editor({
      extensions: paperExtensions(),
      content: { type: 'doc', content: [{ type: 'callout', attrs: { suggestion: S1 }, content: [para('MIKE', false)] }, { type: 'blockquote', content: [para('alpha', false)] }] },
    });
    press({ from: startOf('MIKE') + 2, to: startOf('alpha') + 2 }, 'Mod-Shift-b');
    expect(editor.state.doc.child(0).type.name).toBe('blockquote');
    edit(editor);
    resolveSuggestions(editor, null, false);
    expect(editor.getText()).toContain('alpha');
    expect(editor.getText()).not.toContain('MIKE');
  });

  it("doesn't let a list toggle join a person's line into query's suggested paragraph in the person's list", () => {
    const S2 = { id: 's2', kind: 'insert', author: 'query', runId: null };
    const task = (text: string) => ({ type: 'taskItem', attrs: { checked: false }, content: [para(text, false)] });
    editor = new Editor({
      extensions: paperExtensions(),
      content: {
        type: 'doc',
        content: [
          { type: 'taskList', attrs: { suggestion: S1 }, content: [task('NOVEMBER'), task('OSCAR')] },
          { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', attrs: { suggestion: S2 }, content: [{ type: 'text', text: 'PAPA' }] }, para('bravo', false)] }] },
        ],
      },
    });
    press({ from: startOf('NOVEMBER') + 4, to: startOf('PAPA') + 2 }, 'Mod-Shift-7');
    expect(lines()).toContain('bravo');
    resolveSuggestions(editor, null, false);
    expect(editor.getText()).toContain('bravo');
    expect(editor.getText()).not.toContain('NOVEMBER');
  });

  it("doesn't let Backspace pull a person's paragraph into query's suggested paragraph inside a quote above", () => {
    editor = new Editor({ extensions: paperExtensions(), content: { type: 'doc', content: [{ type: 'blockquote', content: [para('Agent.', true)] }, para('Mine2.', false)] } });
    press(startOf('Mine2.'), 'Backspace');
    expect(lines()).toEqual(['Agent.', 'Mine2.']);
    resolveSuggestions(editor, null, false);
    expect(editor.getText()).toContain('Mine2.');
  });

  it('joins blocks that carry no suggestion as before', () => {
    editor = twoBlocks('none');
    press(9, 'Backspace');
    expect(texts()).toEqual(['Agent.Mine.']);
  });
});

describe('suggestedByLabel', () => {
  it("names query for its own suggestions and the MCP caller for theirs", () => {
    expect(suggestedByLabel('query')).toBe('Suggested by query');
    expect(suggestedByLabel('zidane')).toBe('Suggested by query');
    expect(suggestedByLabel('ana@acme.com')).toBe('Suggested by ana@acme.com');
    expect(suggestedByLabel('Someone')).toBe('Suggested by Someone');
  });
});
