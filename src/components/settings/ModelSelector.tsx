'use client';

import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useModelMode } from '@/hooks/useModelMode';

/**
 * Settings-page counterpart to the composer's {@link ModelPicker} — same
 * preference, same `/api/models` gating. Renders a note instead of a control
 * when there is nothing to choose.
 */
export function ModelSelector() {
  const { model, setModel, available, optionFor } = useModelMode();

  // Nothing to name until /api/models answers.
  if (available.length === 0) return null;

  if (available.length < 2) {
    return (
      <p className="text-sm text-muted-foreground">
        {optionFor(model).label} — no alternatives available on this account.
      </p>
    );
  }

  return (
    // Classes rather than a fully inline `gridTemplateColumns`: an inline style
    // can't be overridden by a media query, so with 3-4 models each tile was
    // 60-85px wide on a phone and the descriptions became one word per line.
    // The data-driven count survives as a custom property the class reads.
    <div
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:[grid-template-columns:repeat(var(--model-count),minmax(0,1fr))]"
      style={{ '--model-count': available.length } as React.CSSProperties}
    >
      {available.map((option) => (
        <button
          key={option}
          onClick={() => setModel(option)}
          className={cn(
            'relative flex flex-col items-center gap-2 rounded-lg border p-4 text-center transition-colors',
            'hover:bg-accent hover:text-accent-foreground',
            model === option ? 'border-primary bg-primary/5' : 'border-border',
          )}
        >
          {model === option && (
            <div className="absolute right-2 top-2">
              <Check className="h-4 w-4 text-primary-text" />
            </div>
          )}
          <span className="font-medium">{optionFor(option).label}</span>
          <span className="text-xs text-muted-foreground">{optionFor(option).description}</span>
        </button>
      ))}
    </div>
  );
}
