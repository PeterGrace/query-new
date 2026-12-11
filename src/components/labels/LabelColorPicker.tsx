'use client';

import { Check } from 'lucide-react';
import {
  LABEL_COLORS,
  LABEL_COLOR_CLASSES,
  LabelColor,
  labelColorTitle,
  toLabelColor,
} from '@/lib/labels/colors';
import { cn } from '@/lib/utils';

/** A small colored dot — used to preview a label's color in dense lists. */
export function LabelColorDot({ color, className }: { color?: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-block h-2.5 w-2.5 shrink-0 rounded-full',
        LABEL_COLOR_CLASSES[toLabelColor(color)].swatch,
        className,
      )}
    />
  );
}

/** Row of swatches for choosing a label's color. */
export function LabelColorPicker({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (color: LabelColor) => void;
  className?: string;
}) {
  const selected = toLabelColor(value);

  return (
    <div className={cn('flex flex-wrap gap-1.5', className)}>
      {LABEL_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          title={labelColorTitle(color)}
          aria-label={labelColorTitle(color)}
          aria-pressed={selected === color}
          onClick={() => onChange(color)}
          className={cn(
            'flex h-6 w-6 items-center justify-center rounded-full transition-transform hover:scale-110',
            LABEL_COLOR_CLASSES[color].swatch,
            selected === color && 'ring-2 ring-foreground ring-offset-2 ring-offset-background',
          )}
        >
          {selected === color && <Check className="h-3.5 w-3.5 text-white" />}
        </button>
      ))}
    </div>
  );
}
