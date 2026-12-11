import { Extension, Mark, Node, mergeAttributes, type AnyExtension, type Attributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit, TableCell, TableHeader } from '@tiptap/extension-table';
import Highlight from '@tiptap/extension-highlight';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { common, createLowlight } from 'lowlight';
import Image from '@tiptap/extension-image';
import UniqueID from '@tiptap/extension-unique-id';
import { Plugin, type Transaction } from '@tiptap/pm/state';
import type { Node as PMNodeType, ResolvedPos } from '@tiptap/pm/model';
import type { StepMap } from '@tiptap/pm/transform';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { DecorationSet } from '@tiptap/pm/view';
import type { DataBlockAttrs, SuggestionAttr, SuggestionMarkAttrs } from './types';
import { isSafePaperColor, MAX_CELL_SPAN } from './update-attrs';

// The paper document's schema, shared by the editor (src/components/paper),
// and the server (agent edits, Markdown export, search text). No React and no
// DOM here: node views are attached on the client (PaperEditor.tsx) by
// extending these nodes.

/** Top-level block types: each gets a stable `id` and may carry a block suggestion. */
export const PAPER_BLOCK_TYPES = [
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'taskList',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'table',
  'image',
  'dataBlock',
  'callout',
  'details',
] as const;

/** Notion's palette, for a block's text or background (the `color` attribute) and inline colour. */
export const PAPER_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;
export type PaperColor = (typeof PAPER_COLORS)[number];

// Re-check on read too: legacy documents and remote updates need not have passed /sync.
const PaperColor = Color.extend({
  addGlobalAttributes() {
    return (this.parent?.() ?? []).map((group) => ({
      ...group,
      attributes: {
        ...group.attributes,
        color: {
          ...group.attributes.color,
          parseHTML: (el: HTMLElement) => {
            const color = group.attributes.color?.parseHTML?.(el);
            return isSafePaperColor(color) ? color : null;
          },
          renderHTML: (attrs: Record<string, unknown>) => (isSafePaperColor(attrs.color) ? { style: `color: ${attrs.color}` } : {}),
        },
      },
    }));
  },
});

const PaperHighlight = Highlight.extend({
  addAttributes() {
    const attributes: Attributes = this.parent?.() ?? {};
    return {
      ...attributes,
      color: {
        ...attributes?.color,
        parseHTML: (el: HTMLElement) => {
          const color = attributes?.color.parseHTML?.(el);
          return isSafePaperColor(color) ? color : null;
        },
        renderHTML: (attrs: Record<string, unknown>) =>
          isSafePaperColor(attrs.color) ? { 'data-color': attrs.color, style: `background-color: ${attrs.color}; color: inherit` } : {},
      },
    };
  },
});

/** Block types a colour applies to: text blocks, not charts or images. */
export const COLORABLE_TYPES = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'callout', 'details'];

export const lowlight = createLowlight(common);

/** The Yjs XML fragment the document lives in (Collaboration's default). */
export const PAPER_FRAGMENT = 'default';

function jsonAttr(name: string) {
  return {
    default: null,
    parseHTML: (el: HTMLElement) => {
      const raw = el.getAttribute(`data-${name}`);
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs[name] == null ? {} : { [`data-${name}`]: JSON.stringify(attrs[name]) },
  };
}

/**
 * A chart, story block (KPIs, table, callout, slide) or SQL result from real
 * data. A snapshot: `payload` is what is drawn; `sql` (with the artifact it was
 * saved as) is what Refresh re-runs.
 */
export const DataBlock = Node.create({
  name: 'dataBlock',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      kind: { default: 'chart' satisfies DataBlockAttrs['kind'] },
      payload: jsonAttr('payload'),
      sql: { default: null },
      artifactId: { default: null },
      sessionId: { default: null },
      connectionId: { default: null },
      refreshedAt: { default: null },
      title: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="data-block"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'data-block' })];
  },
});

/** A Notion-style callout: an emoji and tone around ordinary blocks. */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'paragraph+',
  defining: true,
  addAttributes() {
    return {
      tone: { default: 'info' },
      emoji: { default: '💡' },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'callout' }), 0];
  },
});

/** An image uploaded to (or made by the agent for) this paper: `assetId` names its paper_assets row. */
export const PaperImage = Image.extend({
  draggable: true,
  addAttributes() {
    return {
      ...this.parent?.(),
      assetId: { default: null },
      caption: { default: null },
      width: { default: null },
    };
  },
}).configure({ inline: false, allowBase64: false });

/**
 * A comment thread's anchor: `threadId` is the thread's top-level comment id
 * (artifact_comments.id). `excludes: ''` lets threads overlap.
 */
export const CommentMark = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',
  addAttributes() {
    return { threadId: { default: null } };
  },
  parseHTML() {
    return [{ tag: 'span[data-comment]', getAttrs: (el) => ({ threadId: (el as HTMLElement).getAttribute('data-comment') }) }];
  },
  renderHTML({ HTMLAttributes }) {
    const { threadId, ...rest } = HTMLAttributes;
    return ['span', mergeAttributes(rest, { 'data-comment': threadId, class: 'paper-comment' }), 0];
  },
});

function suggestionMark(name: 'suggestionInsert' | 'suggestionDelete', tag: 'ins' | 'del') {
  return Mark.create({
    name,
    inclusive: false,
    excludes: '',
    addAttributes() {
      return {
        id: { default: null },
        author: { default: 'query' },
        runId: { default: null },
      } satisfies Record<keyof SuggestionMarkAttrs, unknown>;
    },
    parseHTML() {
      return [{ tag: `${tag}[data-suggestion]` }];
    },
    renderHTML({ HTMLAttributes }) {
      const { id, author, runId, ...rest } = HTMLAttributes;
      return [
        tag,
        mergeAttributes(rest, {
          'data-suggestion': id,
          'data-author': author,
          ...(runId ? { 'data-run': runId } : {}),
          class: name === 'suggestionInsert' ? 'paper-suggestion-insert' : 'paper-suggestion-delete',
        }),
        0,
      ];
    },
  });
}

/** Text the agent proposes adding. Accepting drops the mark; rejecting deletes the text. */
export const SuggestionInsert = suggestionMark('suggestionInsert', 'ins');
/** Text the agent proposes removing. Accepting deletes the text; rejecting drops the mark. */
export const SuggestionDelete = suggestionMark('suggestionDelete', 'del');

/**
 * A whole block the agent proposes adding (or removing): the `suggestion`
 * attribute on any top-level block.
 */
export const BlockSuggestion = Extension.create({
  name: 'blockSuggestion',
  addGlobalAttributes() {
    return [
      {
        types: [...PAPER_BLOCK_TYPES],
        attributes: {
          suggestion: {
            default: null,
            keepOnSplit: false,
            parseHTML: (el) => {
              const raw = el.getAttribute('data-block-suggestion');
              if (!raw) return null;
              try {
                return JSON.parse(raw) as SuggestionAttr;
              } catch {
                return null;
              }
            },
            renderHTML: (attrs) => {
              const s = attrs.suggestion as SuggestionAttr | null;
              if (!s) return {};
              return {
                'data-block-suggestion': JSON.stringify(s),
                class: s.kind === 'insert' ? 'paper-block-suggestion-insert' : 'paper-block-suggestion-delete',
              };
            },
          },
        },
      },
    ];
  },
});

function blockSuggestionId(node: PMNodeType): string | null {
  return (node.attrs.suggestion as SuggestionAttr | null | undefined)?.id ?? null;
}

/**
 * The block suggestions at `$pos`, innermost first: the leaf after it, then
 * each ancestor that carries one. A whole chain, not the nearest, so text that
 * keeps its own suggestion but goes under query's suggested container (or out
 * of one) counts as moved.
 */
function suggestionIdsAt($pos: ResolvedPos): string[] {
  const ids: string[] = [];
  const leaf = $pos.nodeAfter && blockSuggestionId($pos.nodeAfter);
  if (leaf) ids.push(leaf);
  for (let d = $pos.depth; d >= 1; d--) {
    const id = blockSuggestionId($pos.node(d));
    if (id) ids.push(id);
  }
  return ids;
}

function suggestionsAt($pos: ResolvedPos): string {
  return JSON.stringify(suggestionIdsAt($pos));
}

/**
 * Whether a step joins text into a top-level block with a different block
 * suggestion: the joined block keeps one block's attributes, so a person's
 * text would land under query's suggestion (and go with a Reject), or query's
 * under none. Whatever the step came from: Backspace, Delete and their
 * variants, a selection typed over, cut or dropped. Each side is the chain of
 * suggestions from the text up to its top-level block, so wrapping query's
 * paragraph in a list or quote with a person's (its suggestion stays on it) is
 * let through. Two textblocks merged into one must have the same chain too,
 * inside one top-level block as well (a join after such a wrap, a list toggle),
 * and inside one, text the step keeps can't go under a suggestion it wasn't
 * under (a person's block moved into query's nested callout). Text the step
 * deletes moves nothing, so joining an empty block is let through, as is any
 * other step within one block (a split, a lift out of query's list, Accept).
 */
export function joinsAcrossSuggestion(before: PMNodeType, after: PMNodeType, map: StepMap): boolean {
  const deleted: Array<[number, number]> = [];
  map.forEach((oldStart, oldEnd) => deleted.push([oldStart, oldEnd]));
  if (deleted.length === 0) return false;
  const from = Math.min(...deleted.map(([a]) => a));
  const to = Math.max(...deleted.map(([, b]) => b));
  const touched: Array<{ node: PMNodeType; pos: number }> = [];
  before.forEach((node, pos) => {
    if (pos < to && pos + node.nodeSize > from) touched.push({ node, pos });
  });
  // Each textblock the step merges into, by its start after the step: the chain of the first textblock in it.
  const merged = new Map<number, string>();
  const mergesAcross = (at: number, bias: -1 | 1): boolean => {
    const $at = before.resolve(at);
    if (!$at.parent.isTextblock) return false;
    const $after = after.resolve(map.map(at, bias));
    if (!$after.parent.isTextblock) return false;
    const chain = suggestionsAt(before.resolve($at.start()));
    const into = merged.get($after.start());
    if (into === undefined) merged.set($after.start(), chain);
    return into !== undefined && into !== chain;
  };
  // Only a textblock a range starts or ends in can merge, and only if it keeps text next to the range: text the previous range deletes isn't kept (a ReplaceAroundStep's second range starts at the end of a textblock its first emptied). A range's end needs no such check: ranges touch only in a ReplaceAroundStep with an empty gap, and a gap inside a textblock runs to its end (`Fitter.mustMoveInline`), so the first range already ends there. ProseMirror keeps the one the step starts in, so that one counts even when the step empties it.
  for (const [i, [a, b]] of deleted.entries()) {
    if ((a === from || a > Math.max(before.resolve(a).start(), deleted[i - 1]?.[1] ?? 0)) && mergesAcross(a, -1)) return true;
    if (b < before.resolve(b).end() && mergesAcross(b, 1)) return true;
  }
  if (touched.length === 1) {
    // Inside one top-level block, what a step moves is the kept content right after a range: the first leaf there must not gain a suggestion.
    const end = touched[0].pos + touched[0].node.nodeSize;
    for (const [i, [, b]] of deleted.entries()) {
      let leaf = -1;
      before.nodesBetween(b, Math.min(end, deleted[i + 1]?.[0] ?? end), (child, childPos) => {
        if (leaf >= 0) return false;
        if (!child.isLeaf) return true;
        leaf = Math.max(childPos, b);
        return false;
      });
      if (leaf < 0) continue;
      const was = suggestionIdsAt(before.resolve(leaf));
      if (suggestionIdsAt(after.resolve(map.map(leaf, 1))).some((id) => !was.includes(id))) return true;
    }
    return false;
  }
  for (const { node, pos } of touched) {
    // What is left of the block's content once the step's ranges are taken out.
    let kept: Array<[number, number]> = [[pos + 1, pos + node.nodeSize - 1]];
    for (const [a, b] of deleted) {
      kept = kept.flatMap(([s, e]): Array<[number, number]> => {
        if (b <= s || a >= e) return [[s, e]];
        const parts: Array<[number, number]> = [[s, a], [b, e]];
        return parts.filter(([x, y]) => y > x);
      });
    }
    for (const [s, e] of kept) {
      // The first leaf of each textblock and each leaf block: nested blocks in one top-level block can carry different suggestions.
      const leaves: number[] = [];
      let inTextblock = false;
      before.nodesBetween(s, e, (child, childPos, parent) => {
        if (!child.isLeaf) {
          if (child.isTextblock) inTextblock = true;
          return true;
        }
        if (parent?.isTextblock) {
          if (!inTextblock) return false;
          inTextblock = false;
        }
        leaves.push(Math.max(childPos, s));
        return false;
      });
      for (const leaf of leaves) {
        if (suggestionsAt(after.resolve(map.map(leaf, 1))) !== suggestionsAt(before.resolve(leaf))) return true;
      }
    }
  }
  return false;
}

/**
 * Each textblock's text in from..to, keyed by the block suggestion of its
 * top-level block and its chain (`suggestionsAt`): text moved under query's
 * nested suggested paragraph counts, and so does query's paragraph moved
 * whole into a person's list or quote.
 */
function textsIn(doc: PMNodeType, from: number, to: number, out: Array<{ text: string; id: string }>): void {
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const text = node.textBetween(Math.max(from - pos - 1, 0), Math.min(to - pos - 1, node.content.size));
    const $pos = doc.resolve(pos + 1);
    if (text) out.push({ text, id: JSON.stringify([blockSuggestionId($pos.node(1)), suggestionsAt($pos)]) });
    return false;
  });
}

/**
 * Whether a transaction deletes text from one top-level block and inserts it
 * again, exactly, into a block with a different block suggestion. TipTap's
 * list keymap (Backspace below a list) and ProseMirror's join into a quote
 * move text that way, which `joinsAcrossSuggestion` doesn't see: no step keeps
 * the text. Text that only holds the deleted text (a paste over query's block
 * that repeats it) is new text, not moved.
 */
export function movesAcrossSuggestion(tr: Transaction): boolean {
  const deleted: Array<{ text: string; id: string }> = [];
  const inserted: Array<{ text: string; id: string }> = [];
  tr.steps.forEach((step, i) => {
    const before = tr.docs[i];
    const after = tr.docs[i + 1] ?? tr.doc;
    step.getMap().forEach((oldStart, oldEnd, newStart, newEnd) => {
      if (oldEnd > oldStart) textsIn(before, oldStart, oldEnd, deleted);
      if (newEnd > newStart) textsIn(after, newStart, newEnd, inserted);
    });
  });
  return inserted.some((ins) => deleted.some((del) => del.id !== ins.id && ins.text === del.text));
}

/** Refuses those joins in this editor's own transactions; a remote change (y-sync's) is the document as it is. */
export const SuggestionJoinGuard = Extension.create({
  name: 'suggestionJoinGuard',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        filterTransaction: (tr) =>
          !!tr.getMeta(ySyncPluginKey) ||
          (!tr.steps.some((step, i) => joinsAcrossSuggestion(tr.docs[i], tr.docs[i + 1] ?? tr.doc, step.getMap())) && !movesAcrossSuggestion(tr)),
      }),
    ];
  },
});

/**
 * A block's colour, as Notion has it: `blue` colours the text, `blue_background`
 * the block. Stored as a name, drawn by the app's CSS in light and dark.
 */
export const BlockColor = Extension.create({
  name: 'blockColor',
  addGlobalAttributes() {
    return [
      {
        types: COLORABLE_TYPES,
        attributes: {
          color: {
            default: null,
            keepOnSplit: true,
            parseHTML: (el) => el.getAttribute('data-color'),
            renderHTML: (attrs) => (attrs.color ? { 'data-color': attrs.color } : {}),
          },
        },
      },
    ];
  },
});

/**
 * A pasted HTML span is a whole number held to 1–MAX_CELL_SPAN, which
 * prosemirror-tables can lay out and /sync stores. Anything else is 1,
 * including "100%": a browser spans its table's own columns, while 100 here
 * would mean 100 real columns and pad every other row with blanks.
 */
function spanAttr(name: 'colspan' | 'rowspan') {
  return {
    default: 1,
    parseHTML: (el: HTMLElement) => {
      const digits = /^\s*\+?(\d+)\s*$/.exec(el.getAttribute(name) ?? '')?.[1];
      return digits ? Math.min(Math.max(Number(digits), 1), MAX_CELL_SPAN) : 1;
    },
  };
}

/** Table cells keep their column alignment (Markdown's `---:`); numbers are right-aligned. */
function alignedCell<T extends typeof TableCell | typeof TableHeader>(cell: T) {
  return cell.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        colspan: spanAttr('colspan'),
        rowspan: spanAttr('rowspan'),
        align: {
          default: null,
          parseHTML: (el: HTMLElement) => el.getAttribute('data-align') || el.style.textAlign || null,
          renderHTML: (attrs: Record<string, unknown>) => (attrs.align ? { 'data-align': attrs.align } : {}),
        },
      };
    },
  });
}

/**
 * Code blocks, highlighted, without the highlighter taking the editor down: a
 * language that isn't text (a hand-made overwrite, which /sync's check can't
 * see: update-attrs.ts) makes highlight.js throw inside Y.applyUpdate in every
 * open editor, which then draws an empty paper. The document then shows
 * unhighlighted, and nothing is written back.
 */
const PaperCodeBlock = CodeBlockLowlight.extend({
  addProseMirrorPlugins() {
    return (this.parent?.() ?? []).map((plugin) => {
      const state = plugin.spec.state;
      if (!state || !plugin.spec.key) return plugin;
      // The same key: the plugin's decorations prop reads its state by it.
      return new Plugin({
        ...plugin.spec,
        state: {
          init: (config, instance) => {
            try {
              return state.init(config, instance);
            } catch {
              return DecorationSet.empty;
            }
          },
          apply: (tr, value, oldState, newState) => {
            try {
              return state.apply(tr, value, oldState, newState);
            } catch {
              return DecorationSet.empty;
            }
          },
        },
      });
    });
  },
});

export const LINK_REL = 'noopener noreferrer nofollow';

/**
 * A click on a link opens it in a new tab. Browsers don't follow links in an
 * editable page (a read-only one follows them itself), and Tiptap's
 * openOnClick would open them without the rel, giving the page its opener.
 */
const openLinkOnClick = new Plugin({
  props: {
    handleClick: (view, _pos, event) => {
      // Shift-click extends the selection into the link.
      if (!view.editable || event.button !== 0 || event.shiftKey) return false;
      const link = (event.target as HTMLElement | null)?.closest?.('a');
      // The raw attribute: Link renders a refused href as "", which link.href resolves to this page.
      if (!link?.getAttribute('href') || !view.dom.contains(link)) return false;
      event.preventDefault();
      window.open(link.href, '_blank', 'noopener,noreferrer');
      return true;
    },
  },
});

/**
 * StarterKit, with links drawn with this target and rel and no class, whatever
 * the document or a paste holds: an editor's update can store any attributes
 * on a link, and a class ("fixed inset-0") would lay it over the whole page.
 */
const PaperStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((ext) =>
      ext instanceof Mark && ext.name === 'link'
        ? ext.extend({
            addAttributes() {
              return {
                ...this.parent?.(),
                target: { default: '_blank', parseHTML: () => '_blank', renderHTML: () => ({ target: '_blank' }) },
                rel: { default: LINK_REL, parseHTML: () => LINK_REL, renderHTML: () => ({ rel: LINK_REL }) },
                class: { default: null, parseHTML: () => null, renderHTML: () => ({}) },
              };
            },
            addProseMirrorPlugins() {
              return [...(this.parent?.() ?? []), openLinkOnClick];
            },
          })
        : ext,
    );
  },
});

export interface PaperExtensionOptions {
  /** Placeholder and other client-only extensions, appended last. */
  extra?: AnyExtension[];
  /** Replaces nodes by name (the client's versions with React node views). */
  overrides?: Partial<Record<'dataBlock' | 'image' | 'callout', AnyExtension>>;
  /** UniqueID's filterTransaction (the client skips remote changes). */
  uniqueIdFilter?: ((tr: Transaction) => boolean) | null;
}

export function paperExtensions(options: PaperExtensionOptions = {}): AnyExtension[] {
  return [
    PaperStarterKit.configure({
      // Collaboration brings its own undo, which only undoes your own edits.
      undoRedo: false,
      // CodeBlockLowlight below: the same node, highlighted.
      codeBlock: false,
      link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: LINK_REL, target: '_blank' } },
      heading: { levels: [1, 2, 3] },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: true, cellMinWidth: 80 }, tableCell: false, tableHeader: false }),
    alignedCell(TableCell),
    alignedCell(TableHeader),
    PaperHighlight.configure({ multicolor: true }),
    TextStyle,
    PaperColor,
    PaperCodeBlock.configure({ lowlight, defaultLanguage: null, HTMLAttributes: { class: 'paper-code' } }),
    // Open or closed is each reader's own, as in Notion: opening a toggle is not an edit.
    Details.configure({ persist: false, HTMLAttributes: { class: 'paper-toggle' } }),
    DetailsSummary,
    DetailsContent,
    BlockColor,
    options.overrides?.image ?? PaperImage,
    options.overrides?.dataBlock ?? DataBlock,
    options.overrides?.callout ?? Callout,
    CommentMark,
    SuggestionInsert,
    SuggestionDelete,
    BlockSuggestion,
    SuggestionJoinGuard,
    UniqueID.configure({
      types: [...PAPER_BLOCK_TYPES],
      filterTransaction: options.uniqueIdFilter ?? null,
    }),
    ...(options.extra ?? []),
  ];
}
