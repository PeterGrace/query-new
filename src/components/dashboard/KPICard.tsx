'use client';

import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { KPIConfig } from '@/types';

interface KPICardProps {
  config: KPIConfig;
}

function formatValue(value: string | number | null | undefined, config: KPIConfig): string {
  if (value == null) return '—';
  const num = typeof value === 'string' ? parseFloat(value) : value;
  if (isNaN(num)) return String(value);

  let formatted: string;
  switch (config.format) {
    case 'currency':
      formatted = num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
      break;
    case 'percent':
      formatted = num.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      break;
    default:
      formatted = num.toLocaleString('en-US');
  }

  const prefix = config.prefix ?? (config.format === 'currency' ? '$' : '');
  const suffix = config.suffix ?? (config.format === 'percent' ? '%' : '');

  return `${prefix}${formatted}${suffix}`;
}

export function KPICard({ config }: KPICardProps) {
  const trendColor =
    config.trend === 'up'
      ? 'text-emerald-500'
      : config.trend === 'down'
        ? 'text-red-500'
        : 'text-muted-foreground';

  const TrendIcon =
    config.trend === 'up'
      ? TrendingUp
      : config.trend === 'down'
        ? TrendingDown
        : Minus;

  return (
    <div className="flex flex-col justify-center h-full px-3 py-2 sm:px-4 sm:py-3 min-w-0">
      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider truncate">
        {config.label}
      </p>
      {/* `truncate` because the card is `overflow-hidden`: a value like
          $1,234,567 was silently clipped mid-digit in a narrow cell. */}
      <p className="text-xl sm:text-2xl font-bold mt-1 truncate tabular-nums" style={config.color ? { color: config.color } : undefined}>
        {formatValue(config.value, config)}
      </p>
      {config.comparisonValue !== undefined && (
        <div className={`flex items-center gap-1 mt-1 text-xs ${trendColor}`}>
          <TrendIcon className="h-3 w-3" />
          <span>
            {formatValue(config.comparisonValue, config)}
            {config.comparisonLabel && ` ${config.comparisonLabel}`}
          </span>
        </div>
      )}
    </div>
  );
}
