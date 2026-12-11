'use client';

import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ChipInputProps {
  value: string[];
  onChange: (value: string[]) => void;
  /** The text input's id, for a <Label htmlFor>. */
  id?: string;
  /** Names the input and the chips' remove buttons, e.g. "Input tables". */
  label: string;
  /** Whether a comma ends an entry, typed or pasted. Off for values that may hold one. */
  splitOnComma?: boolean;
  placeholder?: string;
  'aria-describedby'?: string;
  className?: string;
}

/**
 * A list of strings as removable chips. Enter (or a comma, unless
 * `splitOnComma` is off) adds the typed entry, as does leaving the field;
 * Backspace in the empty field removes the last chip; pasting several lines
 * adds one chip per line. An entry already in the list isn't added again.
 */
export function ChipInput({ value, onChange, id, label, splitOnComma = true, placeholder, className, ...rest }: ChipInputProps) {
  const [draft, setDraft] = React.useState('');
  const [announcement, setAnnouncement] = React.useState('');
  const inputRef = React.useRef<HTMLInputElement>(null);

  const add = (texts: string[]) => {
    const parts = texts.flatMap((t) => (splitOnComma ? t.split(',') : [t])).map((t) => t.trim()).filter(Boolean);
    const next = [...value];
    const dropped: string[] = [];
    for (const part of parts) {
      if (next.includes(part)) dropped.push(part);
      else next.push(part);
    }
    setDraft('');
    const added = next.slice(value.length);
    if (added.length > 0) onChange(next);
    const notes = [added.length > 0 && `Added ${added.join(', ')}`, ...[...new Set(dropped)].map((d) => `${d} is already listed`)].filter(Boolean);
    if (notes.length > 0) setAnnouncement(notes.join('. '));
  };

  const remove = (i: number) => {
    onChange(value.filter((_, j) => j !== i));
    setAnnouncement(`Removed ${value[i]}`);
  };

  return (
    <div
      className={cn(
        'flex min-h-9 w-full flex-wrap items-center gap-1 rounded-field border border-input bg-transparent px-2 py-1 shadow-xs transition-[color,border-color,box-shadow] focus-within:border-input-focus focus-within:ring-[3px] focus-within:ring-ring/50',
        className,
      )}
      onClick={(e) => {
        if (e.target === e.currentTarget) inputRef.current?.focus();
      }}
    >
      {value.length > 0 && (
        <ul className="flex max-w-full flex-wrap items-center gap-1" aria-label={`${label} (entries)`}>
          {value.map((entry, i) => (
            <li key={`${i}:${entry}`} className="inline-flex max-w-full items-center gap-0.5 rounded bg-muted py-0.5 pr-0.5 pl-1.5 font-mono text-xs">
              <span className="break-all">{entry}</span>
              <button
                type="button"
                aria-label={`Remove ${entry} from ${label}`}
                className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                onClick={() => {
                  remove(i);
                  inputRef.current?.focus();
                }}
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={inputRef}
        id={id}
        aria-label={id ? undefined : label}
        aria-describedby={rest['aria-describedby']}
        className="h-7 min-w-32 flex-1 bg-transparent font-mono text-xs outline-none focus-visible:ring-0 focus-visible:ring-offset-0 placeholder:text-placeholder"
        placeholder={placeholder ?? (splitOnComma ? 'Type, then Enter or comma' : 'Type, then Enter')}
        value={draft}
        onChange={(e) => {
          const text = e.target.value;
          // A typed comma (or one dropped in by autocomplete) ends the entry.
          if (splitOnComma && text.includes(',')) add([text]);
          else setDraft(text);
        }}
        onKeyDown={(e) => {
          // IME and predictive keyboards fire Enter to commit a candidate, not the entry.
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') {
            // Never submits a surrounding form.
            e.preventDefault();
            add([draft]);
          } else if (e.key === 'Backspace' && draft === '' && value.length > 0) {
            e.preventDefault();
            remove(value.length - 1);
          }
        }}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text');
          if (!/[\r\n]/.test(text) && !(splitOnComma && text.includes(','))) return;
          e.preventDefault();
          // Into the typed text at the caret, over any selection.
          const input = e.currentTarget;
          const start = input.selectionStart ?? draft.length;
          const end = input.selectionEnd ?? start;
          add((draft.slice(0, start) + text + draft.slice(end)).split(/\r?\n/));
        }}
        onBlur={() => {
          if (draft.trim()) add([draft]);
        }}
      />
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
