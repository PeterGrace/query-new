'use client';

import type { ChartGranularityOption } from '@/types';

interface GranularityToggleProps {
  options: ChartGranularityOption[];
  activeKey: string;
  onChange: (key: string) => void;
}

/** Segmented control for switching a chart's time bucket (daily/weekly/monthly). */
export function GranularityToggle({ options, activeKey, onChange }: GranularityToggleProps) {
  return (
    <div
      role="group"
      aria-label="Time bucket"
      className="no-capture inline-flex items-center rounded-md border bg-muted/40 p-0.5"
    >
      {options.map((option) => {
        const isActive = option.key === activeKey;
        return (
          <button
            key={option.key}
            type="button"
            onClick={() => onChange(option.key)}
            aria-pressed={isActive}
            title={option.description ?? option.label}
            className={`rounded px-2.5 py-1.5 md:py-0.5 text-xs font-medium transition-colors ${
              isActive
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
