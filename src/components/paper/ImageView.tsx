'use client';

import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { cn } from '@/lib/utils';
import { isUuid } from '@/lib/paper/ids';
import type { SuggestionAttr } from '@/lib/paper/types';
import { BlockErrorBoundary, UnreadableBlock } from './BlockErrorBoundary';
import { usePaperContext } from './PaperContext';
import { BlockSuggestionBar } from './SuggestionBar';

export function ImageView(props: NodeViewProps) {
  return (
    <BlockErrorBoundary resetKey={props.node} fallback={<NodeViewWrapper data-drag-handle><UnreadableBlock /></NodeViewWrapper>}>
      <PaperImageView {...props} />
    </BlockErrorBoundary>
  );
}

function PaperImageView({ node, updateAttributes, selected, editor }: NodeViewProps) {
  const { paperId, canEdit, resolveSuggestion } = usePaperContext();
  const { src, assetId, alt, caption } = node.attrs as { src: string | null; assetId: unknown; alt: string | null; caption: string | null };
  // Only this paper's own images are fetched, whatever src the document holds:
  // an editor's update can put any URL there, and every viewer would load it.
  const ownSrc = isUuid(assetId) ? `/api/papers/${paperId}/assets/${assetId}` : null;
  const suggestion = (node.attrs.suggestion as SuggestionAttr | null) ?? null;
  return (
    <NodeViewWrapper
      as="figure"
      className={cn(
        'paper-image my-4 overflow-hidden rounded-lg',
        selected && 'ring-2 ring-ring',
        suggestion?.kind === 'insert' && 'border border-violet-400/70',
        suggestion?.kind === 'delete' && 'border border-red-400/70 opacity-60',
      )}
      data-drag-handle
    >
      {suggestion && <BlockSuggestionBar kind={suggestion.kind} author={suggestion.author} canEdit={canEdit} onResolve={(accept) => resolveSuggestion(suggestion.id, accept)} />}
      {ownSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={ownSrc} alt={alt ?? caption ?? ''} className="mx-auto block max-h-[640px] max-w-full rounded-md" draggable={false} />
      ) : (
        <div className="flex h-32 items-center justify-center rounded-md bg-muted text-sm text-muted-foreground">{src || assetId ? 'Image unavailable' : 'Uploading…'}</div>
      )}
      <figcaption contentEditable={false} className="mt-1 text-center">
        {editor.isEditable && canEdit ? (
          <input
            value={caption ?? ''}
            onChange={(e) => updateAttributes({ caption: e.target.value || null })}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="Add a caption"
            className="w-full bg-transparent text-center text-sm text-muted-foreground placeholder:text-muted-foreground/50 focus:outline-none"
          />
        ) : (
          caption && <span className="text-sm text-muted-foreground">{caption}</span>
        )}
      </figcaption>
    </NodeViewWrapper>
  );
}
