'use client';

import { Zap, MousePointerClick, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useRoutingMode, RoutingMode } from '@/hooks/useRoutingMode';

interface RoutingOption {
  value: RoutingMode;
  label: string;
  icon: React.ReactNode;
  description: string;
}

const options: RoutingOption[] = [
  {
    value: 'auto',
    label: 'Auto',
    icon: <Zap className="h-5 w-5" />,
    description: 'Automatically picks the best mode for your prompt',
  },
  {
    value: 'manual',
    label: 'Manual',
    icon: <MousePointerClick className="h-5 w-5" />,
    description: 'Shows a confirmation before routing your prompt',
  },
];

export function RoutingModeSelector() {
  const { mode, setMode } = useRoutingMode();

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {options.map((option) => (
        <button
          key={option.value}
          onClick={() => setMode(option.value)}
          className={cn(
            'relative flex flex-col items-center gap-2 rounded-lg border p-4 transition-colors',
            'hover:bg-accent hover:text-accent-foreground',
            mode === option.value
              ? 'border-primary bg-primary/5'
              : 'border-border'
          )}
        >
          {mode === option.value && (
            <div className="absolute right-2 top-2">
              <Check className="h-4 w-4 text-primary-text" />
            </div>
          )}
          <div
            className={cn(
              'rounded-full p-2',
              mode === option.value ? 'bg-primary text-primary-foreground' : 'bg-muted'
            )}
          >
            {option.icon}
          </div>
          <span className="font-medium">{option.label}</span>
          <span className="text-xs text-muted-foreground">{option.description}</span>
        </button>
      ))}
    </div>
  );
}
