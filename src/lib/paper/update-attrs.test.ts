import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { MAX_CELL_SPAN, refusedAttribute } from './update-attrs';
import { jsonToUpdate } from './ydoc';

/** What /sync refuses: attribute values no editor makes, which break every editor that opens the paper. */

function withAttribute(name: string, value: unknown): Uint8Array {
  const doc = new Y.Doc();
  const el = new Y.XmlElement(name === 'language' ? 'codeBlock' : 'tableCell');
  doc.getXmlFragment('default').insert(0, [el]);
  el.setAttribute(name, value as string);
  return Y.encodeStateAsUpdate(doc);
}

describe('refusedAttribute', () => {
  it.each([
    ['a number language', 'language', 5],
    ['an object language', 'language', { toString: 1 }],
    ['a binary language', 'language', new Uint8Array([1])],
    ['a colspan past the cap', 'colspan', MAX_CELL_SPAN + 1],
    ['a fractional rowspan', 'rowspan', 1.5],
    ['a zero colspan', 'colspan', 0],
    ['a text colspan', 'colspan', '2'],
  ])('refuses %s', (_name, key, value) => {
    expect(refusedAttribute(withAttribute(key, value))).toMatch(key === 'language' ? /language/ : new RegExp(key));
  });

  describe.each(['textStyle', 'highlight'])('%s color', (type) => {
    function withColor(color: unknown): Uint8Array {
      return jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Color', marks: [{ type, attrs: { color } }] }] }] });
    }

    it.each(['red; position: fixed; inset: 0', 'url(https://example.com/color)', 5, { color: 'red' }])('refuses %j', (color) => {
      expect(refusedAttribute(withColor(color))).toMatch(/color/);
    });

    it.each(['blue', '#2563eb', 'rgb(37, 99, 235)', null])('takes %j', (color) => {
      expect(refusedAttribute(withColor(color))).toBeNull();
    });

    it.each([type, `${type}--abcdefgh`])('checks incremental formatting with key %s', (key) => {
      const doc = new Y.Doc();
      const text = new Y.XmlText();
      doc.getXmlFragment('default').insert(0, [text]);
      text.insert(0, 'Color');
      const before = Y.encodeStateVector(doc);
      text.format(0, 5, { [key]: { color: 'red; position: fixed' } });
      expect(refusedAttribute(Y.encodeStateAsUpdate(doc, before))).toMatch(/color/);
      doc.destroy();
    });
  });

  it('takes what the editor makes', () => {
    expect(refusedAttribute(withAttribute('language', 'sql'))).toBeNull();
    expect(refusedAttribute(withAttribute('colspan', 3))).toBeNull();
    const table = jsonToUpdate({
      type: 'doc',
      content: [
        { type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'select 1' }] },
        { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 2, rowspan: 1 }, content: [{ type: 'paragraph' }] }] }] },
      ],
    });
    expect(refusedAttribute(table)).toBeNull();
  });

  it('throws on what is not a Yjs update', () => {
    expect(() => refusedAttribute(new Uint8Array([255, 255, 255]))).toThrow();
  });
});
