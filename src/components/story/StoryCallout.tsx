'use client';

import { AlertTriangle, DatabaseZap, Lightbulb } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CalloutTone } from '@/lib/story/types';

const TONES = {
  insight: { Icon: Lightbulb, label: 'Insight', className: 'border-l-amber-500 bg-amber-500/5', icon: 'text-amber-600 dark:text-amber-400' },
  caveat: { Icon: AlertTriangle, label: 'Caveat', className: 'border-l-orange-500 bg-orange-500/5', icon: 'text-orange-600 dark:text-orange-400' },
  data_quality: { Icon: DatabaseZap, label: 'Data quality', className: 'border-l-sky-500 bg-sky-500/5', icon: 'text-sky-600 dark:text-sky-400' },
} as const;

export function StoryCallout({ tone, title, body }: { tone: CalloutTone; title?: string; body: string }) {
  const t = TONES[tone];
  return (
    <div role="note" className={cn('flex gap-2.5 rounded-field border border-input border-l-4 px-3 py-2.5', t.className)}>
      <t.Icon className={cn('size-4 mt-0.5 shrink-0', t.icon)} aria-hidden="true" />
      <div className="min-w-0 text-sm leading-relaxed">
        <p className="font-medium">
          <span className="sr-only">{t.label}: </span>
          {title ?? t.label}
        </p>
        <p className="text-muted-foreground">{body}</p>
      </div>
    </div>
  );
}
