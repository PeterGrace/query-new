'use client';

import { useState } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { CheckSquare, ChevronDown, ChevronRight, Code, Heading1, Heading2, Heading3, Lightbulb, List, ListOrdered, Quote, Text } from 'lucide-react';
import { COLORABLE_TYPES, PAPER_COLORS, type PaperColor } from '@/lib/paper/extensions';
import { cn } from '@/lib/utils';

// The bubble menu's Notion-style "Turn into" and "Color": change the block the
// selection is in without retyping it.

interface TurnInto {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  active: (e: Editor) => boolean;
  run: (e: Editor) => void;
}

const TURN_INTO: TurnInto[] = [
  { label: 'Text', icon: Text, active: (e) => e.isActive('paragraph') && !e.isActive('bulletList') && !e.isActive('orderedList') && !e.isActive('taskList') && !e.isActive('blockquote') && !e.isActive('callout') && !e.isActive('details'), run: (e) => e.chain().focus().clearNodes().run() },
  { label: 'Heading 1', icon: Heading1, active: (e) => e.isActive('heading', { level: 1 }), run: (e) => e.chain().focus().clearNodes().setHeading({ level: 1 }).run() },
  { label: 'Heading 2', icon: Heading2, active: (e) => e.isActive('heading', { level: 2 }), run: (e) => e.chain().focus().clearNodes().setHeading({ level: 2 }).run() },
  { label: 'Heading 3', icon: Heading3, active: (e) => e.isActive('heading', { level: 3 }), run: (e) => e.chain().focus().clearNodes().setHeading({ level: 3 }).run() },
  { label: 'Bulleted list', icon: List, active: (e) => e.isActive('bulletList'), run: (e) => e.chain().focus().clearNodes().toggleBulletList().run() },
  { label: 'Numbered list', icon: ListOrdered, active: (e) => e.isActive('orderedList'), run: (e) => e.chain().focus().clearNodes().toggleOrderedList().run() },
  { label: 'To-do list', icon: CheckSquare, active: (e) => e.isActive('taskList'), run: (e) => e.chain().focus().clearNodes().toggleTaskList().run() },
  { label: 'Toggle', icon: ChevronRight, active: (e) => e.isActive('details'), run: (e) => e.chain().focus().clearNodes().setDetails().run() },
  { label: 'Quote', icon: Quote, active: (e) => e.isActive('blockquote'), run: (e) => e.chain().focus().clearNodes().toggleBlockquote().run() },
  { label: 'Callout', icon: Lightbulb, active: (e) => e.isActive('callout'), run: (e) => e.chain().focus().clearNodes().wrapIn('callout').run() },
  { label: 'Code', icon: Code, active: (e) => e.isActive('codeBlock'), run: (e) => e.chain().focus().clearNodes().toggleCodeBlock().run() },
];

const SWATCH: Record<PaperColor, string> = {
  gray: 'oklch(0.55 0 0)',
  brown: 'oklch(0.5 0.06 50)',
  orange: 'oklch(0.6 0.15 55)',
  yellow: 'oklch(0.62 0.13 85)',
  green: 'oklch(0.55 0.12 150)',
  blue: 'oklch(0.52 0.14 250)',
  purple: 'oklch(0.52 0.16 300)',
  pink: 'oklch(0.58 0.16 350)',
  red: 'oklch(0.55 0.19 25)',
};

/** The top-level block holding the selection, if it takes a colour. */
function colorableBlock(editor: Editor): { pos: number; color: string | null } | null {
  const { $from } = editor.state.selection;
  if ($from.depth < 1) return null;
  const node = $from.node(1);
  if (!COLORABLE_TYPES.includes(node.type.name)) return null;
  return { pos: $from.before(1), color: (node.attrs.color as string | null) ?? null };
}

function setBlockColor(editor: Editor, color: PaperColor | null) {
  const block = colorableBlock(editor);
  if (!block) return;
  editor.chain().focus().command(({ tr }) => {
    tr.setNodeAttribute(block.pos, 'color', color);
    return true;
  }).run();
}

const menuButton = 'flex h-7 items-center gap-1 rounded-md px-1.5 text-xs hover:bg-accent';

export function BlockFormatMenu({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState<'turn' | 'color' | null>(null);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      current: TURN_INTO.find((t) => t.active(e))?.label ?? 'Text',
      color: colorableBlock(e)?.color ?? null,
      colorable: colorableBlock(e) !== null,
    }),
  });
  const keep = (e: React.MouseEvent) => e.preventDefault();

  return (
    <div className="relative flex items-center">
      <button type="button" onMouseDown={keep} onClick={() => setOpen(open === 'turn' ? null : 'turn')} className={menuButton} aria-expanded={open === 'turn'} title="Turn into">
        {state.current}
        <ChevronDown className="h-3 w-3 opacity-60" />
      </button>
      {state.colorable && (
        <button type="button" onMouseDown={keep} onClick={() => setOpen(open === 'color' ? null : 'color')} className={menuButton} aria-expanded={open === 'color'} title="Color">
          <span className="text-sm font-semibold" style={{ color: state.color ? SWATCH[state.color as PaperColor] : undefined }}>A</span>
          <ChevronDown className="h-3 w-3 opacity-60" />
        </button>
      )}
      {open === 'turn' && (
        <div className="absolute left-0 top-full z-50 mt-2 w-48 rounded-menu border bg-popover p-1 text-popover-foreground shadow-lg">
          <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">Turn into</p>
          {TURN_INTO.map((t) => (
            <button
              key={t.label}
              type="button"
              onMouseDown={keep}
              onClick={() => { t.run(editor); setOpen(null); }}
              className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-accent', state.current === t.label && 'bg-accent')}
            >
              <t.icon className="h-3.5 w-3.5 text-muted-foreground" />
              {t.label}
            </button>
          ))}
        </div>
      )}
      {open === 'color' && (
        <div className="absolute left-0 top-full z-50 mt-2 w-44 rounded-menu border bg-popover p-1 text-popover-foreground shadow-lg">
          <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">Color</p>
          <button type="button" onMouseDown={keep} onClick={() => { setBlockColor(editor, null); setOpen(null); }} className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-accent', !state.color && 'bg-accent')}>
            <span className="flex h-5 w-5 items-center justify-center rounded border text-xs font-semibold">A</span> Default
          </button>
          {PAPER_COLORS.map((c) => (
            <button key={c} type="button" onMouseDown={keep} onClick={() => { setBlockColor(editor, c); setOpen(null); }} className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm capitalize hover:bg-accent', state.color === c && 'bg-accent')}>
              <span className="flex h-5 w-5 items-center justify-center rounded border text-xs font-semibold" style={{ color: SWATCH[c] }}>A</span> {c}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
