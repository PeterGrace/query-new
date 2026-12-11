'use client';

import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ShadcnChart } from '@/components/document/ShadcnChart';
import { CHART_COLORS } from '@/lib/charts/config';
import { useIsMobile } from '@/hooks/useIsMobile';
import { formatRate as pct, type AttemptStats, type ReliabilityStats, type ReliabilityWindow } from '@/lib/db/reliability-core';

type GroupBy = 'time' | 'model' | 'surface';

function Tile({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </CardContent>
    </Card>
  );
}

export function ReliabilityView({
  range,
  stats,
  overloadedByTime,
}: {
  range: ReliabilityWindow;
  stats: ReliabilityStats;
  /** Overloaded attempts per bucket, from the same snapshot as `stats`. */
  overloadedByTime: Record<string, number>;
}) {
  const isMobile = useIsMobile();
  const [groupBy, setGroupBy] = useState<GroupBy>('time');
  const { totals, runs } = stats;
  const callsMade = totals.succeeded + totals.failedAttempts;
  // Stats and the error report come from one snapshot (getReliabilityPage), so these agree.
  const overloadedAt = (t: AttemptStats) => overloadedByTime[t.key] ?? 0;
  const overloaded = stats.byTime.reduce((n, t) => n + overloadedAt(t), 0);
  // Hourly labels as "13:00": the axis formatter would turn "2026-10-08 13:00" into "Oct 8" for every hour.
  const label = (key: string) => (range === '24h' ? key.slice(11) : key);
  // Time rows newest first, skipping empty buckets: the chart already shows the gaps.
  const busy = stats.byTime.filter((t) => t.succeeded + t.failedAttempts > 0 || (t.runs && t.runs.completed + t.runs.failed + t.runs.cancelled > 0));
  const rows: AttemptStats[] = { time: busy.reverse(), model: stats.byModel, surface: stats.bySurface }[groupBy];
  const showRuns = groupBy !== 'model';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile
          label="Run success rate"
          value={pct(runs.successRate)}
          detail={`${runs.completed} completed, ${runs.failed} failed, ${runs.cancelled} cancelled`}
        />
        <Tile
          label="Agent call success rate"
          value={pct(totals.attemptSuccessRate)}
          detail={`${totals.succeeded} succeeded, ${totals.failedAttempts} failed attempts`}
        />
        <Tile label="Turn failure rate" value={pct(totals.turnFailureRate)} detail={`${totals.failedTurns} ${totals.failedTurns === 1 ? 'turn' : 'turns'} failed after retries`} />
        <Tile label="Failed runs" value={String(runs.failed)} detail="Any reason; error groups below" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">Agent calls per {range === '24h' ? 'hour' : 'day'} (UTC)</CardTitle>
          <p className="text-sm text-muted-foreground">
            {callsMade} calls made
            {`, ${overloaded} overloaded (${pct(callsMade > 0 ? overloaded / callsMade : null)})`}
          </p>
        </CardHeader>
        <CardContent>
          <div className="h-[220px]">
            <ShadcnChart
              compact={isMobile}
              surface="var(--card)"
              config={{
                type: 'bar',
                data: stats.byTime.map((t) => {
                  const over = overloadedAt(t);
                  return { date: label(t.key), Succeeded: t.succeeded, Overloaded: over, 'Other failures': t.failedAttempts - over };
                }),
                xAxis: 'date',
                yAxis: ['Succeeded', 'Overloaded', 'Other failures'],
                colors: [CHART_COLORS[1], CHART_COLORS[4], CHART_COLORS[0]],
                stacked: true,
              }}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4 space-y-0">
          <CardTitle className="text-sm font-medium">Breakdown</CardTitle>
          <Tabs value={groupBy} onValueChange={(v) => setGroupBy(v as GroupBy)}>
            <TabsList>
              <TabsTrigger value="time">{range === '24h' ? 'Hour' : 'Day'}</TabsTrigger>
              <TabsTrigger value="model">Model</TabsTrigger>
              <TabsTrigger value="surface">Surface</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th scope="col" className="text-left py-2 pr-4 font-medium">
                    {{ time: range === '24h' ? 'Hour (UTC)' : 'Day (UTC)', model: 'Model', surface: 'Surface' }[groupBy]}
                  </th>
                  <th scope="col" className="text-right py-2 px-4 font-medium">Succeeded</th>
                  <th scope="col" className="text-right py-2 px-4 font-medium">Failed attempts</th>
                  <th scope="col" className="text-right py-2 px-4 font-medium">Call success</th>
                  <th scope="col" className="text-right py-2 px-4 font-medium">Turns failed</th>
                  <th scope="col" className={`text-right py-2 font-medium ${showRuns ? 'px-4' : 'pl-4'}`}>Turn failure</th>
                  {showRuns && (
                    <>
                      <th scope="col" className="text-right py-2 px-4 font-medium">Failed runs</th>
                      <th scope="col" className="text-right py-2 pl-4 font-medium">Run success</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-b last:border-0">
                    <td className={`py-2 pr-4 ${groupBy === 'model' ? 'font-mono text-xs' : ''}`}>{r.key}</td>
                    <td className="py-2 px-4 text-right">{r.succeeded}</td>
                    <td className="py-2 px-4 text-right">{r.failedAttempts}</td>
                    <td className="py-2 px-4 text-right">{pct(r.attemptSuccessRate)}</td>
                    <td className="py-2 px-4 text-right">{r.failedTurns}</td>
                    <td className={`py-2 text-right ${showRuns ? 'px-4' : 'pl-4'}`}>{pct(r.turnFailureRate)}</td>
                    {showRuns && (
                      <>
                        <td className="py-2 px-4 text-right">{r.runs?.failed ?? 0}</td>
                        <td className="py-2 pl-4 text-right">{pct(r.runs?.successRate ?? null)}</td>
                      </>
                    )}
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={showRuns ? 8 : 6} className="py-4 text-center text-muted-foreground">
                      No agent calls in this range
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground mt-3">
            {range === '24h' ? 'Last 24 hours = the past 23 UTC hours plus the current one so far.' : 'Last 7 days = the past 6 UTC days plus today so far.'}{' '}
            Call success = succeeded / (succeeded + failed attempts); a failed attempt that was retried still counts.
            Turn failure = turns that failed after every retry / all turns. Run success = completed / (completed + failed),
            cancelled runs excluded. Runs have no model, so the Model view shows calls only. Eval runs are excluded.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
