'use client';

import { X } from 'lucide-react';
import { Label } from '@/types';
import { cn } from '@/lib/utils';
import { LABEL_COLOR_CLASSES, toLabelColor } from '@/lib/labels/colors';

interface LabelChipProps {
  label: Pick<Label, 'id' | 'name' | 'description'> & {
    color?: string;
    owner?: Label['owner'];
  };
  /** Renders an × that calls this. Omit for a read-only chip. */
  onRemove?: (labelId: string) => void;
  onClick?: (labelId: string) => void;
  active?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

function tooltipFor(label: LabelChipProps['label']): string {
  const parts = [label.name];
  if (label.description) parts.push(label.description);
  if (label.owner?.email) parts.push(`Owner: ${label.owner.email}`);
  return parts.join('\n');
}

/**
 * A single label rendered as a pill. Used read-only on cards and list rows, and
 * interactively (removable / toggleable) in the picker and filter.
 */
export function LabelChip({
  label,
  onRemove,
  onClick,
  active = false,
  size = 'sm',
  className,
}: LabelChipProps) {
  const interactive = !!onClick;
  const palette = LABEL_COLOR_CLASSES[toLabelColor(label.color)];

  return (
    <span
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={
        interactive
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              onClick(label.id);
            }
          : undefined
      }
      onKeyDown={
        interactive
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onClick(label.id);
              }
            }
          : undefined
      }
      title={tooltipFor(label)}
      className={cn(
        'inline-flex max-w-[12rem] items-center gap-1 rounded-full border font-medium transition-colors',
        size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs',
        active ? palette.active : palette.chip,
        interactive && !active && 'hover:brightness-95 dark:hover:brightness-125 cursor-pointer',
        interactive && active && 'cursor-pointer',
        className,
      )}
    >
      <span className="truncate">{label.name}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove label ${label.name}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRemove(label.id);
          }}
          // A bare 10px glyph is not a tappable target; the negative margin
          // buys hit area without changing how the chip reads.
          className="shrink-0 -mr-1 flex size-6 items-center justify-center opacity-60 hover:opacity-100 md:size-auto md:mr-0"
        >
          <X className={size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
        </button>
      )}
    </span>
  );
}

/** Convenience wrapper for the common "row of read-only chips" case. */
export function LabelChipList({
  labels,
  max,
  size = 'sm',
  className,
}: {
  labels: Label[];
  /** Show at most this many, then a "+N" chip. */
  max?: number;
  size?: 'sm' | 'md';
  className?: string;
}) {
  if (!labels.length) return null;

  const shown = max ? labels.slice(0, max) : labels;
  const overflow = labels.length - shown.length;

  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {shown.map((label) => (
        <LabelChip key={label.id} label={label} size={size} />
      ))}
      {overflow > 0 && (
        <span
          className="text-[10px] text-muted-foreground"
          title={labels.slice(shown.length).map((l) => l.name).join(', ')}
        >
          +{overflow}
        </span>
      )}
    </div>
  );
}
