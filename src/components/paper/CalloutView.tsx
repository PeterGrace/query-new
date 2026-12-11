'use client';

import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { cn } from '@/lib/utils';

const TONES: Record<string, string> = {
  info: 'bg-sky-50 border-sky-200 dark:bg-sky-500/10 dark:border-sky-500/30',
  warning: 'bg-amber-50 border-amber-200 dark:bg-amber-500/10 dark:border-amber-500/30',
  success: 'bg-emerald-50 border-emerald-200 dark:bg-emerald-500/10 dark:border-emerald-500/30',
  neutral: 'bg-muted border-border',
};
const ORDER = ['info', 'warning', 'success', 'neutral'];
const EMOJI: Record<string, string> = { info: '💡', warning: '⚠️', success: '✅', neutral: '📝' };

export function CalloutView({ node, updateAttributes, editor }: NodeViewProps) {
  const tone = String(node.attrs.tone ?? 'info');
  return (
    <NodeViewWrapper className={cn('paper-callout my-3 flex gap-3 rounded-lg border px-4 py-3', TONES[tone] ?? TONES.info)}>
      <button
        type="button"
        contentEditable={false}
        disabled={!editor.isEditable}
        className="select-none text-lg leading-7"
        title="Change style"
        onClick={() => {
          const next = ORDER[(ORDER.indexOf(tone) + 1) % ORDER.length];
          updateAttributes({ tone: next, emoji: EMOJI[next] });
        }}
      >
        {String(node.attrs.emoji ?? '💡')}
      </button>
      <NodeViewContent className="min-w-0 flex-1" />
    </NodeViewWrapper>
  );
}
