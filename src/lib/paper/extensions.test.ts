// @vitest-environment jsdom
import { type Content, Editor, Extension, getSchema } from '@tiptap/core';
import Collaboration, { isChangeOrigin } from '@tiptap/extension-collaboration';
import { DOMParser, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import type { Transaction } from '@tiptap/pm/state';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { LINK_REL, PAPER_FRAGMENT, paperExtensions } from './extensions';
import { MAX_CELL_SPAN, refusedAttribute } from './update-attrs';
import { paperSchema } from './ydoc';

/** A link as the editor draws it, whatever attributes the document holds. */

describe('paper links', () => {
  it("draw with the app's target and rel and no class, not the document's", () => {
    const schema = paperSchema();
    const mark = schema.mark('link', { href: 'https://example.com', target: '_self', rel: 'opener', class: 'fixed inset-0 z-50' });
    const [tag, attrs] = schema.marks.link.spec.toDOM!(mark, true) as [string, Record<string, unknown>];
    expect(tag).toBe('a');
    expect(attrs).toMatchObject({ href: 'https://example.com', target: '_blank', rel: LINK_REL });
    expect(attrs.class ?? null).toBeNull();
  });

  function linkEditor(editable: boolean, content: Content = '<p>See <a href="https://example.com/a">the report</a> here.</p>') {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({ element, editable, extensions: paperExtensions(), content });
    const click = (target: Element, init: MouseEventInit = {}) => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
      editor.view.someProp('handleClick', (f) => f(editor.view, 0, Object.defineProperty(event, 'target', { value: target })));
      return event;
    };
    return { editor, click };
  }

  it('open in a new tab, without the opener, on a click in an editable paper', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { editor, click } = linkEditor(true);
    const event = click(editor.view.dom.querySelector('a')!);
    expect(open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer');
    expect(event.defaultPrevented).toBe(true);
    open.mockRestore();
    editor.destroy();
  });

  it('leave a read-only paper to the browser, and text that is not a link alone', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const readOnly = linkEditor(false);
    readOnly.click(readOnly.editor.view.dom.querySelector('a')!);
    const editable = linkEditor(true);
    editable.click(editable.editor.view.dom.querySelector('p')!);
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
    readOnly.editor.destroy();
    editable.editor.destroy();
  });

  it('leave a shift-click, which extends the selection, and a link with a refused href alone', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const shift = linkEditor(true);
    const event = shift.click(shift.editor.view.dom.querySelector('a')!, { shiftKey: true });
    // As markdown import stores it: the href unchecked.
    const refused = linkEditor(true, {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'the report', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }],
    });
    const link = refused.editor.view.dom.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('');
    refused.click(link);
    expect(open).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    open.mockRestore();
    shift.editor.destroy();
    refused.editor.destroy();
  });
});

describe.each(['textStyle', 'highlight'])('paper %s colors', (type) => {
  it.each(['red; position: fixed; inset: 0', 'url(https://example.com/color)', 5, { color: 'red' }])('does not render legacy color %j', (color) => {
    const schema = paperSchema();
    const mark = schema.mark(type, { color });
    const [, attrs] = schema.marks[type].spec.toDOM!(mark, true) as [string, Record<string, unknown>];
    expect(attrs.style).toBeUndefined();
    expect(attrs['data-color']).toBeUndefined();
  });

  it('renders a palette color', () => {
    const schema = paperSchema();
    const mark = schema.mark(type, { color: 'blue' });
    const [, attrs] = schema.marks[type].spec.toDOM!(mark, true) as [string, Record<string, unknown>];
    expect(attrs.style).toContain(type === 'textStyle' ? 'color: blue' : 'background-color: blue');
  });

  it.each(['red; position: fixed', 'url(https://example.com/color)'])('does not import unsafe color %j', (color) => {
    const dom = document.createElement('div');
    const el = document.createElement(type === 'highlight' ? 'mark' : 'span');
    el.textContent = 'Color';
    el.setAttribute('data-color', color);
    el.setAttribute('style', `color: ${color}`);
    dom.append(el);
    const parsed = DOMParser.fromSchema(paperSchema()).parse(dom);
    const mark = parsed.firstChild!.firstChild!.marks.find((m) => m.type.name === type);
    // Parsing a CSS declaration may already reduce it to the safe colour alone.
    expect(mark?.attrs.color ?? null).toBe(type === 'textStyle' && color.startsWith('red;') ? 'red' : null);
  });
});

const tableSchema = getSchema(paperExtensions());
const SPAN_VALUES: Array<[raw: string | null, expected: number]> = [
  ['0', 1],
  ['1.5', 1],
  ['', 1],
  ['100%', 1],
  ['-3', 1],
  ['abc', 1],
  [' 3 ', 3],
  ['+2', 2],
  ['2', 2],
  ['5000', MAX_CELL_SPAN],
  [null, 1],
];
const SPAN_PARSE_CASES = (['td', 'th'] as const).flatMap((tag) =>
  (['colspan', 'rowspan'] as const).flatMap((attribute) => SPAN_VALUES.map(([raw, expected]) => [tag, attribute, raw, expected] as const)),
);

function parsedCell(tag: 'td' | 'th', attribute: 'colspan' | 'rowspan', raw: string | null): ProseMirrorNode {
  const dom = document.createElement('div');
  const attr = raw === null ? '' : ` ${attribute}="${raw}"`;
  dom.innerHTML = `<table><tbody><tr><${tag}${attr}>Cell</${tag}></tr></tbody></table>`;
  return DOMParser.fromSchema(tableSchema).parse(dom).firstChild!.firstChild!.firstChild!;
}

function tableCells(doc: ProseMirrorNode): ProseMirrorNode[] {
  const cells: ProseMirrorNode[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') cells.push(node);
    return true;
  });
  return cells;
}

function validSpan(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_CELL_SPAN;
}

const APPEND_TRANSACTION_LIMIT = 50;

function tablePasteFuse() {
  const state = { root: null as Transaction | null, rounds: 0, maxRounds: 0 };
  const extension = Extension.create({
    name: 'tablePasteFuse',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          appendTransaction(transactions) {
            // Every appended transaction points at its original dispatch, so a repair loop cannot reset this count.
            const root = (transactions[0].getMeta('appendedTransaction') as Transaction | undefined) ?? transactions[0];
            if (state.root !== root) {
              state.root = root;
              state.rounds = 0;
            }
            state.rounds += 1;
            state.maxRounds = Math.max(state.maxRounds, state.rounds);
            if (state.rounds > APPEND_TRANSACTION_LIMIT) {
              throw new Error(`table paste exceeded ${APPEND_TRANSACTION_LIMIT} appendTransaction rounds`);
            }
            return null;
          },
        }),
      ];
    },
  });
  return { extension, state };
}

function collaborativeEditor() {
  const doc = new Y.Doc();
  const updates: Uint8Array[] = [];
  doc.on('update', (update: Uint8Array) => updates.push(update));
  const fuse = tablePasteFuse();
  const element = document.createElement('div');
  document.body.append(element);
  let created!: () => void;
  const ready = new Promise<void>((resolve) => {
    created = resolve;
  });
  const editor = new Editor({
    element,
    extensions: paperExtensions({
      uniqueIdFilter: (tr) => !isChangeOrigin(tr),
      extra: [Collaboration.configure({ document: doc, field: PAPER_FRAGMENT }), fuse.extension],
    }),
    onCreate: () => created(),
  });
  return {
    doc,
    editor,
    fuse,
    ready,
    updateCount: () => updates.length,
    destroy: () => {
      editor.destroy();
      doc.destroy();
      element.remove();
    },
  };
}

describe('paper table spans', () => {
  it.each(SPAN_PARSE_CASES)('parses %s %s=%j as %i', (tag, attribute, raw, expected) => {
    const cell = parsedCell(tag, attribute, raw);
    expect(cell.type.name).toBe(tag === 'td' ? 'tableCell' : 'tableHeader');
    expect(cell.attrs[attribute]).toBe(expected);
    expect(cell.attrs[attribute === 'colspan' ? 'rowspan' : 'colspan']).toBe(1);
  });

  it.each([
    ['a percentage colspan', '<table><tr><td>A</td><td>B</td></tr><tr><td colspan="100%">Total</td></tr></table>'],
    ['a zero rowspan', '<table><tr><td rowspan="0">A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>'],
  ])('pastes %s into a safe Yjs update', async (_name, html) => {
    const { doc, editor, fuse, ready, updateCount, destroy } = collaborativeEditor();
    try {
      await ready;
      const before = updateCount();
      editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);

      expect(editor.state.doc.content.content.some((node) => node.type.name === 'table')).toBe(true);
      const cells = tableCells(editor.state.doc);
      expect(cells.length).toBeGreaterThan(0);
      for (const cell of cells) {
        expect(validSpan(cell.attrs.colspan)).toBe(true);
        expect(validSpan(cell.attrs.rowspan)).toBe(true);
      }
      expect(updateCount()).toBeGreaterThan(before);
      expect(refusedAttribute(Y.encodeStateAsUpdate(doc))).toBeNull();
      expect(fuse.state.maxRounds).toBeLessThanOrEqual(APPEND_TRANSACTION_LIMIT);
    } finally {
      destroy();
    }
  });
});

describe('a code block language that is not text', () => {
  it('leaves the open editor drawing the paper when an overwrite sets one', async () => {
    const { doc, editor, ready, destroy } = collaborativeEditor();
    try {
      await ready;
      editor.commands.setContent({ type: 'doc', content: [{ type: 'codeBlock', attrs: { language: 'sql' }, content: [{ type: 'text', text: 'select 1' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'after' }] }] });
      // Highlighted as before the guard.
      expect(editor.view.dom.querySelector('[class*="hljs-"]')).not.toBeNull();
      // A hand-made overwrite: the key is in the earlier item, so /sync's check (update-attrs.ts) can't see it.
      const remote = new Y.Doc();
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc));
      const before = Y.encodeStateVector(remote);
      const block = remote.getXmlFragment(PAPER_FRAGMENT).get(0) as Y.XmlElement;
      block.setAttribute('language', 5 as unknown as string);
      const overwrite = Y.encodeStateAsUpdate(remote, before);
      expect(refusedAttribute(overwrite)).toBeNull();
      let written = 0;
      doc.on('update', (_update: Uint8Array, origin: unknown) => {
        if (origin !== 'remote') written++;
      });

      expect(() => Y.applyUpdate(doc, overwrite, 'remote')).not.toThrow();
      expect(editor.state.doc.content.content.map((n) => n.type.name)).toEqual(['codeBlock', 'paragraph']);
      expect(editor.state.doc.firstChild!.textContent).toBe('select 1');
      // Drawn as it is, not rewritten: the open tab stores nothing of its own.
      expect(written).toBe(0);
      expect(editor.getHTML()).toContain('select 1');
    } finally {
      destroy();
    }
  });
});
