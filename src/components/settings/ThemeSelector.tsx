'use client';

import { Sun, Moon, Sparkles, Monitor, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme, Theme } from '@/hooks/useTheme';

interface ThemeOption {
  value: Theme;
  label: string;
  icon: React.ReactNode;
  description: string;
}

const themes: ThemeOption[] = [
  {
    value: 'light',
    label: 'Light',
    icon: <Sun className="h-5 w-5" />,
    description: 'Clean and bright',
  },
  {
    value: 'dark',
    label: 'Dark',
    icon: <Moon className="h-5 w-5" />,
    description: 'Easy on the eyes',
  },
  {
    value: 'vibe',
    label: 'Vibe',
    icon: <Sparkles className="h-5 w-5" />,
    description: 'Soft purples & oranges',
  },
  {
    value: 'system',
    label: 'System',
    icon: <Monitor className="h-5 w-5" />,
    description: 'Match your computer',
  },
];

export function ThemeSelector() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {themes.map((option) => (
        <button
          key={option.value}
          onClick={() => setTheme(option.value)}
          className={cn(
            'relative flex flex-col items-center gap-2 rounded-lg border p-4 transition-colors',
            'hover:bg-accent hover:text-accent-foreground',
            theme === option.value
              ? 'border-primary bg-primary/5'
              : 'border-border'
          )}
        >
          {theme === option.value && (
            <div className="absolute right-2 top-2">
              <Check className="h-4 w-4 text-primary-text" />
            </div>
          )}
          <div
            className={cn(
              'rounded-full p-2',
              theme === option.value ? 'bg-primary text-primary-foreground' : 'bg-muted'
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
