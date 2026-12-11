'use client';

import { ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/format-date';

interface CertifiedBadgeProps {
  certifiedAt?: string | null;
  size?: 'sm' | 'md';
  className?: string;
  /** Why the certification has gone stale (edited since, due for re-certification); shown in the tooltip. */
  staleReasons?: string[];
}

export function CertifiedBadge({ certifiedAt, size = 'sm', className, staleReasons = [] }: CertifiedBadgeProps) {
  const iconSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  const textSize = size === 'sm' ? 'text-xs' : 'text-sm';
  const stale = staleReasons.length > 0;
  const Icon = stale ? ShieldAlert : ShieldCheck;

  const badge = (
    <div
      className={cn(
        'inline-flex items-center gap-1',
        stale ? 'text-amber-600 dark:text-amber-400' : 'text-blue-600 dark:text-blue-400',
        className,
      )}
    >
      <Icon className={iconSize} />
      {size === 'md' && <span className={cn('font-medium', textSize)}>Certified</span>}
    </div>
  );

  if (!certifiedAt && !stale) return badge;

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{badge}</TooltipTrigger>
        <TooltipContent>
          {certifiedAt && <p>Certified on {formatDate(certifiedAt)}</p>}
          {staleReasons.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
