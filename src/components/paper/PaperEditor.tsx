'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, ReactNodeViewRenderer, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import { BubbleMenu } from '@tiptap/react/menus';
import Collaboration, { isChangeOrigin } from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import DragHandle from '@tiptap/extension-drag-handle-react';
import FileHandler from '@tiptap/extension-file-handler';
import { Placeholder } from '@tiptap/extensions';
import { Bold, Check, Code, GripVertical, Highlighter, Italic, FileText, Import, Link2, MessageSquarePlus, Plus, Sparkles, Strikethrough, X } from 'lucide-react';
import { toast } from 'sonner';
import { Callout, DataBlock, PaperImage, paperExtensions, PAPER_FRAGMENT } from '@/lib/paper/extensions';
import type { PaperSyncProvider } from '@/lib/paper/provider';
import { PAPER_ASSET_MAX_BYTES } from '@/lib/paper/asset-limits';
import { listSuggestions, resolveSuggestions, suggestedByLabel, suggestionIdAt } from '@/lib/paper/suggestions';
import { markdownToBlocks, paperToMarkdown } from '@/lib/paper/markdown';
import { PAPER_TEMPLATES } from '@/lib/paper/templates';
import { MAX_QUOTE_CHARS, selectionAnchor, type ThreadAnchor } from '@/lib/paper/comment-anchor';
import { Fragment, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { PaperAwarenessUser } from '@/lib/paper/types';
import { cn } from '@/lib/utils';
import { DataBlockView } from './DataBlockView';
import { ImageView } from './ImageView';
import { CalloutView } from './CalloutView';
import { createSlashCommand, type SlashHandlers } from './SlashMenu';
import { BlockFormatMenu } from './BlockFormatMenu';
import { InlineAsk, type InlineAskTarget } from './InlineAsk';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const paperBubbleMenuKey = new PluginKey('paperBubbleMenu');

export interface PaperEditorHandle {
  editor: Editor;
}

interface PaperEditorProps {
  paperId: string;
  provider: PaperSyncProvider;
  user: PaperAwarenessUser;
  canEdit: boolean;
  /** The viewer may start and reply to comment threads. */
  canComment: boolean;
  /** Opens the paper chat; `selection` is put in its composer, if any. */
  onAskQuery: (selection: string | null) => void;
  /** Sends a message from the inline "Ask query" bar to the paper chat's run, without opening it. */
  onAskInline: (message: string) => void;
  /** The paper chat is running. */
  agentBusy: boolean;
  /** The paper chat's current run, once it has one. */
  agentRunId?: string | null;
  /** The paper chat's error, for the inline bar to show while the chat is hidden. */
  agentError?: string | null;
  /** The viewer may run query on this paper. */
  canAsk: boolean;
  /** A thread is being started on the selection; the panel opens its composer, and the server marks the text once it's posted. */
  onStartThread: (anchor: ThreadAnchor) => void;
  onOpenThread: (threadId: string) => void;
  onInsertFrom: () => void;
  onEditor?: (editor: Editor | null) => void;
  /** The suggestion bar's list changed. */
  onSuggestionsChange?: (count: number) => void;
  /** Comment thread ids in the order their anchors appear in the document. */
  onThreadOrderChange?: (threadIds: string[]) => void;
}

export async function uploadPaperImage(paperId: string, file: File): Promise<{ id: string; src: string }> {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error('Only PNG, JPEG, GIF and WebP images can be added');
  if (file.size > PAPER_ASSET_MAX_BYTES) throw new Error(`Images must be ${PAPER_ASSET_MAX_BYTES / 1024 / 1024} MB or smaller`);
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`/api/papers/${paperId}/assets`, { method: 'POST', body: form });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Upload failed');
  return data;
}

function insertImages(editor: Editor, paperId: string, files: File[], pos?: number) {
  for (const file of files) {
    const toastId = toast.loading(`Uploading ${file.name}…`);
    uploadPaperImage(paperId, file)
      .then(({ id, src }) => {
        const node = { type: 'image', attrs: { src, assetId: id, alt: file.name } };
        // After the selection as it is when the upload ends, never over it: by then it can be text selected since.
        if (pos === undefined) editor.chain().focus().insertContentAt(editor.state.selection.to, node).run();
        else editor.chain().insertContentAt(pos, node).focus().run();
        toast.success('Image added', { id: toastId });
      })
      .catch((err) => toast.error(err instanceof Error ? err.message : 'Upload failed', { id: toastId }));
  }
}

function ToolbarButton({ active, onClick, label, children }: { active?: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cn('flex h-7 min-w-7 items-center justify-center gap-1 rounded-md px-1.5 text-sm hover:bg-accent', active && 'bg-accent text-accent-foreground')}
    >
      {children}
    </button>
  );
}

/**
 * The page's selection is in the editor. A read-only editor never has focus
 * (it gets no tabindex), but ProseMirror still follows a selection made in it,
 * and a stale one stays when the reader selects elsewhere.
 */
function selectionInside(dom: HTMLElement): boolean {
  const selection = dom.ownerDocument.getSelection();
  return !!selection && !selection.isCollapsed && !!selection.anchorNode && dom.contains(selection.anchorNode);
}

/** Plain text that reads as Markdown: a heading, list, table, quote, fence or inline emphasis. */
const MARKDOWN_HINT_RE = /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s?|\|.*\||```|<details)|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)/m;

/**
 * Pasted plain text that looks like Markdown (an agent's answer, a README)
 * lands as blocks. HTML pastes, files, and pastes into code keep the default.
 */
function pasteMarkdown(view: EditorView, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data || data.files.length > 0 || data.types.includes('text/html')) return false;
  const text = data.getData('text/plain');
  if (!text || !MARKDOWN_HINT_RE.test(text) || view.state.selection.$from.parent.type.spec.code) return false;
  try {
    const fragment = Fragment.fromJSON(view.state.schema, markdownToBlocks(text));
    if (fragment.size === 0) return false;
    fragment.forEach((node) => node.check());
    view.dispatch(view.state.tr.replaceSelection(Slice.maxOpen(fragment)).scrollIntoView());
    return true;
  } catch {
    // Something the schema can't hold here: paste as text.
    return false;
  }
}

export function PaperEditor({ paperId, provider, user, canEdit, canComment, onAskQuery, onAskInline, agentBusy, agentRunId = null, agentError = null, canAsk, onStartThread, onOpenThread, onInsertFrom, onEditor, onSuggestionsChange, onThreadOrderChange }: PaperEditorProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const editorRef = useRef<Editor | null>(null);
  // The BubbleMenu plugin outlives renders, so its predicate reads the current permission.
  const canCommentRef = useRef(canComment);
  canCommentRef.current = canComment;
  const handlers = useRef<SlashHandlers>({ uploadImage: () => {}, askQuery: () => {}, insertFrom: () => {} });
  useEffect(() => {
    handlers.current = {
      uploadImage: () => fileInput.current?.click(),
      askQuery: () => {
        if (canAsk) openAsk(false);
        else toast.error('Only editors can ask query');
      },
      insertFrom: onInsertFrom,
      canAsk,
    };
  });

  const extensions = useMemo(
    () =>
      paperExtensions({
        overrides: {
          dataBlock: DataBlock.extend({ addNodeView: () => ReactNodeViewRenderer(DataBlockView) }),
          image: PaperImage.extend({ addNodeView: () => ReactNodeViewRenderer(ImageView) }),
          callout: Callout.extend({ addNodeView: () => ReactNodeViewRenderer(CalloutView) }),
        },
        // Ids come with remote changes; only local ones need new ids.
        uniqueIdFilter: (tr) => !isChangeOrigin(tr),
        extra: [
          Collaboration.configure({ document: provider.doc, field: PAPER_FRAGMENT }),
          // The provider itself: CollaborationCaret reads its awareness, and
          // UniqueID waits for its 'synced' before giving blocks ids.
          CollaborationCaret.configure({ provider, user }),
          Placeholder.configure({
            placeholder: ({ node, pos }) =>
              node.type.name === 'heading' ? 'Heading' : pos === 0 ? "Start writing, type '/' for blocks, or press space to ask query" : "Type '/' for commands, or space to ask query",
            showOnlyCurrent: true,
          }),
          // Read when the menu runs a command, never during render.
          createSlashCommand(() => handlers.current),
          // Autolink reads a remote change as typing: on open, every tab would link a word like
          // main.py that ends a block, and store it as its own edit. Each writer links their own.
          Extension.create({
            name: 'noRemoteAutolink',
            addProseMirrorPlugins() {
              return [
                new Plugin({
                  filterTransaction: (tr) => {
                    if (isChangeOrigin(tr)) tr.setMeta('preventAutolink', true);
                    return true;
                  },
                }),
              ];
            },
          }),
          // As in Notion: space on an empty line, or Mod-J, asks query at the cursor.
          Extension.create({
            name: 'askQueryShortcut',
            addKeyboardShortcuts() {
              const open = () => {
                handlers.current.askQuery(this.editor);
                return true;
              };
              return {
                'Mod-j': open,
                Space: () => {
                  const { $from, empty } = this.editor.state.selection;
                  const emptyLine = empty && $from.depth === 1 && $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0;
                  return emptyLine && handlers.current.canAsk ? open() : false;
                },
              };
            },
          }),
          FileHandler.configure({
            allowedMimeTypes: IMAGE_TYPES,
            onDrop: (editor, files, pos) => insertImages(editor, paperId, files, pos),
            onPaste: (editor, files) => insertImages(editor, paperId, files),
          }),
        ],
      }),
    // The provider and user are fixed for the editor's life (the page keys it by provider).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [provider, paperId],
  );

  const editor = useEditor({
    extensions,
    editable: canEdit,
    immediatelyRender: false,
    editorProps: {
      attributes: { class: 'paper-prose focus:outline-none', spellcheck: 'true' },
      // Copy out as Markdown: tables stay tables and list items one per line,
      // instead of every paragraph inside them on its own blank-line block.
      // Text within one paragraph copies as it reads, unescaped.
      clipboardTextSerializer: (slice) =>
        slice.content.childCount === 1 && slice.content.firstChild!.isTextblock
          ? slice.content.firstChild!.textContent
          : paperToMarkdown({ type: 'doc', content: slice.content.toJSON() ?? [] }),
      handlePaste: (view, event) => pasteMarkdown(view, event),
    },
  });

  useEffect(() => {
    editorRef.current = editor;
    onEditor?.(editor);
    return () => onEditor?.(null);
  }, [editor, onEditor]);

  useEffect(() => {
    editor?.setEditable(canEdit);
  }, [editor, canEdit]);

  useEffect(() => {
    if (!editor || canEdit || !canComment) return;
    // Every selectionchange in the page (a caret move in the comment composer
    // too) would be a transaction, each running the whole-document selectors:
    // sent only when the menu should change.
    let shown: boolean | null = null;
    const onSelectionChange = () => {
      const { state, view } = editor;
      const show = selectionInside(view.dom) && !state.selection.empty && !editor.isActive('dataBlock') && !editor.isActive('image');
      if (show === shown) return;
      shown = show;
      view.dispatch(state.tr.setMeta(paperBubbleMenuKey, show ? 'show' : 'hide'));
    };
    const ownerDocument = editor.view.dom.ownerDocument;
    ownerDocument.addEventListener('selectionchange', onSelectionChange);
    return () => ownerDocument.removeEventListener('selectionchange', onSelectionChange);
  }, [editor, canEdit, canComment]);

  // Who I am to the others (name and colour on my cursor).
  useEffect(() => {
    provider.awareness.setLocalStateField('user', user);
  }, [provider, user]);

  // The suggestion count for the header's review bar.
  const suggestionCount = useEditorState({
    editor,
    selector: ({ editor: e }) => (e ? listSuggestions(e.state.doc).length : 0),
  }) ?? 0;
  useEffect(() => onSuggestionsChange?.(suggestionCount), [suggestionCount, onSuggestionsChange]);

  // Joined to a string so the selector's result compares by value.
  const threadOrder = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) return '';
      const ids: string[] = [];
      e.state.doc.descendants((node) => {
        for (const mark of node.marks) {
          const id = mark.type.name === 'comment' ? (mark.attrs.threadId as string | null) : null;
          if (id && !ids.includes(id)) ids.push(id);
        }
        return true;
      });
      return ids.join(',');
    },
  }) ?? '';
  useEffect(() => onThreadOrderChange?.(threadOrder ? threadOrder.split(',') : []), [threadOrder, onThreadOrderChange]);

  // A click on suggested text opens its accept / reject popover; on a comment anchor, its thread.
  const [popover, setPopover] = useState<{ id: string; author: string | null; top: number; left: number } | null>(null);
  const handleClick = useCallback(
    (event: React.MouseEvent) => {
      const target = event.target as HTMLElement;
      // Text suggestions, and suggested text blocks (charts and images have their own bar).
      const anchor = target.closest('ins[data-suggestion], del[data-suggestion], [data-block-suggestion]:not(.paper-data-block):not(.paper-image)') as HTMLElement | null;
      const suggestionId = anchor ? suggestionIdAt(anchor) : null;
      if (anchor && suggestionId) {
        const rect = anchor.getBoundingClientRect();
        // An MCP caller's suggestions are theirs, not query's.
        const author = editor ? (listSuggestions(editor.state.doc).find((s) => s.id === suggestionId)?.author ?? null) : null;
        setPopover({ id: suggestionId, author, top: rect.bottom + 6, left: rect.left });
      } else {
        setPopover(null);
      }
      const thread = (target.closest('[data-comment]') as HTMLElement | null)?.dataset.comment;
      if (thread) onOpenThread(thread);
    },
    [editor, onOpenThread],
  );

  const startThread = useCallback(() => {
    if (!editor) return;
    const { from, to, empty, $from } = editor.state.selection;
    if (empty) return;
    // Outside a text run the server finds nothing to mark: the thread keeps its quote.
    onStartThread(
      selectionAnchor(editor.state.doc, from, to) ?? {
        quote: editor.state.doc.textBetween(from, to, ' ').slice(0, MAX_QUOTE_CHARS),
        blockId: $from.depth >= 1 ? (($from.node(1).attrs.id as string | null) ?? null) : null,
        occurrence: 0,
        context: null,
      },
    );
  }, [editor, onStartThread]);

  // The inline "Ask query" bar, under the block the cursor (or selection) is in.
  const container = useRef<HTMLDivElement>(null);
  const [ask, setAsk] = useState<InlineAskTarget | null>(null);
  function openAsk(withSelection: boolean) {
    const e = editorRef.current;
    if (!e || !container.current) return;
    const { $to, from, to } = e.state.selection;
    const blockPos = $to.depth >= 1 ? $to.before(1) : null;
    const dom = blockPos === null ? null : (e.view.nodeDOM(blockPos) as HTMLElement | null);
    const bottom = dom?.getBoundingClientRect?.().bottom ?? e.view.coordsAtPos(to).bottom;
    // On an empty line, query writes where the line is: after the block before it.
    const index = $to.depth >= 1 ? $to.index(0) : 0;
    const block = blockPos === null ? null : e.state.doc.nodeAt(blockPos);
    const onEmptyLine = !!block && block.type.name === 'paragraph' && block.content.size === 0;
    const anchor = onEmptyLine ? (index > 0 ? e.state.doc.child(index - 1) : null) : block;
    setAsk({
      blockId: (anchor?.attrs.id as string | null) ?? null,
      atStart: onEmptyLine && index === 0,
      selection: withSelection && from !== to ? e.state.doc.textBetween(from, to, ' ').slice(0, 4000) : null,
      top: bottom - container.current.getBoundingClientRect().top + 6,
    });
  }

  // The block under the drag handle; "+" opens the slash menu on a new line below it, as in Notion.
  const handleBlock = useRef<{ pos: number; size: number } | null>(null);
  const addBlockBelow = useCallback(() => {
    const block = handleBlock.current;
    if (!editor || !block) return;
    const at = block.pos + block.size;
    editor.chain().insertContentAt(at, { type: 'paragraph' }).setTextSelection(at + 1).insertContent('/').focus().run();
  }, [editor]);

  const setLink = useCallback(() => {
    if (!editor) return;
    const previous = editor.getAttributes('link').href as string | undefined;
    const href = window.prompt('Link', previous ?? 'https://');
    if (href === null) return;
    if (!href) editor.chain().focus().extendMarkRange('link').unsetLink().run();
    else if (/^(https?:|mailto:|\/)/i.test(href)) editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    else toast.error('Links must start with https://, mailto: or /');
  }, [editor]);

  const marks = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            bold: e.isActive('bold'),
            italic: e.isActive('italic'),
            strike: e.isActive('strike'),
            code: e.isActive('code'),
            highlight: e.isActive('highlight'),
            link: e.isActive('link'),
          }
        : null,
  });

  // An empty page offers ways to start, as Notion's new page does.
  // One empty paragraph: e.isEmpty is also true for a paper holding only an empty table or list, which a template would replace.
  const isEmpty = useEditorState({ editor, selector: ({ editor: e }) => (e ? e.isEmpty && e.state.doc.childCount === 1 && e.state.doc.firstChild?.type.name === 'paragraph' : false) }) ?? false;
  const startFrom = (markdown: string) => {
    if (!editor) return;
    editor.chain().focus().setContent({ type: 'doc', content: markdownToBlocks(markdown) }).run();
  };

  if (!editor) return <div className="min-h-[50vh]" />;

  return (
    <div ref={container} className="relative" onClick={handleClick}>
      {ask && (
        <InlineAsk
          key={`${ask.blockId}:${ask.top}`}
          editor={editor}
          container={container}
          target={ask}
          agentBusy={agentBusy}
          runId={agentRunId}
          error={agentError}
          onSend={onAskInline}
          onOpenChat={() => onAskQuery(null)}
          onClose={() => { setAsk(null); editor.commands.focus(); }}
        />
      )}
      <input
        ref={fileInput}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        multiple
        className="hidden"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) insertImages(editor, paperId, files);
        }}
      />
      {canEdit && (
        <DragHandle editor={editor} className="paper-drag-handle" onNodeChange={({ node, pos }) => { handleBlock.current = node ? { pos, size: node.nodeSize } : null; }}>
          <span className="flex items-center">
            <button
              type="button"
              className="flex h-6 w-5 items-center justify-center rounded text-muted-foreground/60 hover:bg-accent hover:text-foreground"
              aria-label="Add a block below"
              title="Add a block below"
              onMouseDown={(e) => e.preventDefault()}
              onClick={addBlockBelow}
            >
              <Plus className="h-4 w-4" />
            </button>
            <span className="flex h-6 w-5 cursor-grab items-center justify-center rounded text-muted-foreground/60 hover:bg-accent hover:text-foreground" aria-label="Drag to move" title="Drag to move">
              <GripVertical className="h-4 w-4" />
            </span>
          </span>
        </DragHandle>
      )}
      {(canEdit || canComment) && (
        <BubbleMenu
          editor={editor}
          pluginKey={paperBubbleMenuKey}
          // A viewer who may comment selects in a read-only editor, which never has focus: Comment is how they start a thread.
          shouldShow={({ editor: e, state, view }) => (e.isFocused || (!e.isEditable && canCommentRef.current && selectionInside(view.dom))) && !state.selection.empty && !e.isActive('dataBlock') && !e.isActive('image')}
          options={{ placement: 'top' }}
        >
          <div className="flex items-center gap-0.5 rounded-menu border bg-popover p-1 text-popover-foreground shadow-lg">
            {canEdit && (
              <>
                <BlockFormatMenu editor={editor} />
                <span className="mx-0.5 h-5 w-px bg-border" />
                <ToolbarButton label="Bold" active={marks?.bold} onClick={() => editor.chain().focus().toggleBold().run()}><Bold className="h-3.5 w-3.5" /></ToolbarButton>
                <ToolbarButton label="Italic" active={marks?.italic} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic className="h-3.5 w-3.5" /></ToolbarButton>
                <ToolbarButton label="Strikethrough" active={marks?.strike} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough className="h-3.5 w-3.5" /></ToolbarButton>
                <ToolbarButton label="Code" active={marks?.code} onClick={() => editor.chain().focus().toggleCode().run()}><Code className="h-3.5 w-3.5" /></ToolbarButton>
                <ToolbarButton label="Highlight" active={marks?.highlight} onClick={() => editor.chain().focus().toggleHighlight().run()}><Highlighter className="h-3.5 w-3.5" /></ToolbarButton>
                <ToolbarButton label="Link" active={marks?.link} onClick={setLink}><Link2 className="h-3.5 w-3.5" /></ToolbarButton>
                <span className="mx-0.5 h-5 w-px bg-border" />
              </>
            )}
            {canComment && <ToolbarButton label="Comment" onClick={startThread}><MessageSquarePlus className="h-3.5 w-3.5" /><span className="text-xs">Comment</span></ToolbarButton>}
            {canEdit && (
              <ToolbarButton label="Ask query about this" onClick={() => openAsk(true)}>
                <Sparkles className="h-3.5 w-3.5 text-violet-600 dark:text-violet-300" /><span className="text-xs">Ask query</span>
              </ToolbarButton>
            )}
          </div>
        </BubbleMenu>
      )}
      <EditorContent editor={editor} />
      {isEmpty && canEdit && !ask && (
        <div className="absolute inset-x-0 top-12 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
          {canAsk && (
            <button type="button" onClick={() => { editor.commands.focus('start'); openAsk(false); }} className="flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-accent hover:text-foreground">
              <Sparkles className="h-4 w-4 text-violet-600 dark:text-violet-300" /> Ask query to draft
            </button>
          )}
          {PAPER_TEMPLATES.filter((t) => t.markdown).map((t) => (
            <button key={t.id} type="button" onClick={() => startFrom(t.markdown)} title={t.description} className="flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-accent hover:text-foreground">
              <FileText className="h-4 w-4" /> {t.name}
            </button>
          ))}
          <button type="button" onClick={onInsertFrom} className="flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-accent hover:text-foreground">
            <Import className="h-4 w-4" /> From a chat or dashboard
          </button>
        </div>
      )}
      {popover && (
        <div style={{ top: popover.top, left: popover.left }} className="fixed z-50 flex items-center gap-1 rounded-menu border bg-popover p-1 text-sm shadow-lg" onClick={(e) => e.stopPropagation()}>
          <span className="px-2 text-xs text-muted-foreground">{suggestedByLabel(popover.author)}</span>
          {canEdit && (
            <>
              <button type="button" className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-accent" onClick={() => { resolveSuggestions(editor, new Set([popover.id]), false); setPopover(null); }}>
                <X className="h-3.5 w-3.5" /> Reject
              </button>
              <button type="button" className="flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-primary-foreground hover:bg-primary/90" onClick={() => { resolveSuggestions(editor, new Set([popover.id]), true); setPopover(null); }}>
                <Check className="h-3.5 w-3.5" /> Accept
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
