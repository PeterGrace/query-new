'use client';

import { Presentation, AlignLeft, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useStoryBlocksSetting } from '@/hooks/useStoryBlocksSetting';

const options = [
  {
    value: true,
    label: 'On',
    icon: <Presentation className="h-5 w-5" />,
    description: 'Headline figures, slides, tables and notes under each answer',
  },
  {
    value: false,
    label: 'Off',
    icon: <AlignLeft className="h-5 w-5" />,
    description: 'The written answer and any charts you ask for',
  },
];

export function StoryBlocksSelector() {
  const [on, setOn] = useStoryBlocksSetting();

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {options.map((option) => (
        <button
          key={option.label}
          onClick={() => setOn(option.value)}
          aria-pressed={on === option.value}
          className={cn(
            'relative flex flex-col items-center gap-2 rounded-lg border p-4 transition-colors',
            'hover:bg-accent hover:text-accent-foreground',
            on === option.value ? 'border-primary bg-primary/5' : 'border-border'
          )}
        >
          {on === option.value && (
            <div className="absolute right-2 top-2">
              <Check className="h-4 w-4 text-primary" />
            </div>
          )}
          <div className={cn('rounded-full p-2', on === option.value ? 'bg-primary text-primary-foreground' : 'bg-muted')}>
            {option.icon}
          </div>
          <span className="font-medium">{option.label}</span>
          <span className="text-xs text-muted-foreground text-center">{option.description}</span>
        </button>
      ))}
    </div>
  );
}
