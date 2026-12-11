import { Card, CardContent } from '@/components/ui/card';
import type { OrgLimitName, OrgRunLimitStatus } from '@/lib/agent/org-run-limits';
import type { OrgWarehouseLimits, OrgWarehouseUsage, WarehouseLimitName } from '@/lib/warehouse/warehouse-limits';

export interface OrgWarehouseLimitStatus {
  limits: OrgWarehouseLimits;
  usage: OrgWarehouseUsage;
  platformBound: WarehouseLimitName[];
}

const ROWS: Array<{ name: OrgLimitName; label: string; used: (s: OrgRunLimitStatus['usage']) => number }> = [
  { name: 'maxConcurrentRuns', label: 'Analyses running or queued', used: (u) => u.activeRuns },
  { name: 'maxRunsPerHour', label: 'Analyses started in the last hour', used: (u) => u.runsLastHour },
  { name: 'dailyLlmTokens', label: 'LLM tokens in the last 24 hours', used: (u) => u.llmTokensLast24h },
  // getOrgRunLimitStatus always reads the month.
  { name: 'monthlyLlmTokens', label: 'LLM tokens this month (UTC)', used: (u) => u.llmTokensThisMonth ?? 0 },
];

const WAREHOUSE_ROWS: Array<{ name: WarehouseLimitName; label: string; used: (u: OrgWarehouseUsage) => number }> = [
  { name: 'warehouseQueriesPerHour', label: 'Warehouse queries in the last hour', used: (u) => u.queriesLastHour },
  { name: 'warehouseQuerySecondsPerDay', label: 'Warehouse query seconds in the last 24 hours', used: (u) => u.querySecondsLast24h },
  { name: 'warehouseQuerySecondsPerMonth', label: 'Warehouse query seconds this month (UTC)', used: (u) => u.querySecondsThisMonth ?? 0 },
];

const fmt = (n: number) => n.toLocaleString('en-US');

function LimitRow({ label, value, limit, platform }: { label: string; value: number; limit: number | null; platform: boolean }) {
  const reached = limit !== null && value >= limit;
  return (
    <li className="flex justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className={reached ? 'font-medium text-red-700 dark:text-red-400' : undefined}>
        {limit === null ? `${fmt(value)} (no limit)` : `${fmt(value)} of ${fmt(limit)}`}
        {platform ? ' (set by the platform)' : ''}
        {reached ? ' (limit reached)' : ''}
      </span>
    </li>
  );
}

function UnavailableRow({ label }: { label: string }) {
  return (
    <li className="flex justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-muted-foreground">Unavailable (see server logs)</span>
    </li>
  );
}

/**
 * The org's usage limits (org.yaml `limits`, capped by any platform override)
 * and where it stands against each. Read-only.
 */
export function OrgLimitsCard({ status, warehouse }: { status: OrgRunLimitStatus | null; warehouse?: OrgWarehouseLimitStatus | null }) {
  return (
    <Card>
      <CardContent className="space-y-2 text-sm">
        <p className="font-medium">Usage limits</p>
        {!status && !warehouse ? (
          <p className="text-muted-foreground">Unavailable (see server logs)</p>
        ) : (
          <ul className="space-y-1">
            {ROWS.map(({ name, label, used }) =>
              status ? (
                <LimitRow key={name} label={label} value={used(status.usage)} limit={status.limits[name]} platform={status.platformBound.includes(name)} />
              ) : (
                <UnavailableRow key={name} label={label} />
              ),
            )}
            {WAREHOUSE_ROWS.map(({ name, label, used }) =>
              warehouse ? (
                <LimitRow key={name} label={label} value={used(warehouse.usage)} limit={warehouse.limits[name]} platform={warehouse.platformBound.includes(name)} />
              ) : (
                <UnavailableRow key={name} label={label} />
              ),
            )}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
