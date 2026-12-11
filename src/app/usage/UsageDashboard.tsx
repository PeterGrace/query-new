'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Info } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import type { UsageSummary, ViewerSummary, TrendPoint, TokenTrendPoint, TopUser, TimeSavedSummary, HoursTrendPoint, CsatSummary, SpendSummary, SpendTrend } from '@/lib/db/usage-queries';
import { CHART_COLORS } from '@/lib/charts/config';
import { SURFACE_GROUP_SLOTS, USAGE_EXTRA_COLORS, activeGroups, type SurfaceTrendPoint } from '@/lib/db/usage-surface-core';
import { ShadcnChart } from '@/components/document/ShadcnChart';
import type { ChartConfig, ChartData } from '@/types';
import { BASE_HOURS, QUALITY_MULTIPLIER } from '@/lib/agent/time-saved-rubric';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useTheme } from '@/hooks/useTheme';

interface UsageData {
  summary: UsageSummary;
  viewerSummary: ViewerSummary;
  timeSaved: TimeSavedSummary;
  csat: CsatSummary;
  /** Optional: a period refetch answered by a pre-spend server mid-rollout has none. */
  spendSummary?: SpendSummary;
  trends: {
    users: TrendPoint[];
    conversations: SurfaceTrendPoint[];
    tokens: TokenTrendPoint[];
    tokensBySurface: SurfaceTrendPoint[];
    spend?: SpendTrend;
    viewers: TrendPoint[];
    hoursSaved: HoursTrendPoint[];
    mcpUsers: TrendPoint[];
    mcpCalls: TrendPoint[];
  };
  topUsers: TopUser[];
}

function fmt(n: number) {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

// Cents under $1K ("$12.34"), compact above ("$1.2K") so the card stays narrow.
function fmtUsd(n: number) {
  if (Math.abs(n) >= 1000) {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(n);
  }
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

function fmtHours(n: number) {
  return `${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)}h`;
}

// The headline is analyst *labour*, so it reads in analyst working time rather
// than wall-clock time: an 8-hour day, a five-day week.
const HOURS_PER_DAY = 8;
const HOURS_PER_WEEK = HOURS_PER_DAY * 5;
const HOURS_PER_YEAR = HOURS_PER_WEEK * 52;

function plural(n: number, unit: string) {
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

/**
 * Restate a raw hour count as work years / weeks / days / hours — "2.8Kh" means
 * little on its own, "1 year, 18 weeks" is immediately legible. Zero units are
 * dropped so small totals stay short.
 */
function fmtWorkTime(hours: number) {
  const total = Math.round(hours);
  if (total <= 0) return null;

  const years = Math.floor(total / HOURS_PER_YEAR);
  const weeks = Math.floor((total % HOURS_PER_YEAR) / HOURS_PER_WEEK);
  const days = Math.floor((total % HOURS_PER_WEEK) / HOURS_PER_DAY);

  return [
    { value: years, unit: 'year' },
    { value: weeks, unit: 'week' },
    { value: days, unit: 'day' },
    { value: total % HOURS_PER_DAY, unit: 'hour' },
  ]
    .filter((p) => p.value > 0)
    .map((p) => plural(p.value, p.unit))
    .join(', ');
}

// Palette slots are passed as their light values; the chart reads them back
// as slots and picks the dark step in dark mode. A slot past the shared
// palette is no palette colour, which the chart draws as given in both
// themes, so its step is picked here.
function slotColor(slot: number, isDark: boolean): string {
  if (slot < CHART_COLORS.length) return CHART_COLORS[slot];
  return USAGE_EXTRA_COLORS[isDark ? 'dark' : 'light'][slot - CHART_COLORS.length];
}

function trendChart(
  type: 'line' | 'bar',
  data: ChartData[],
  series: Array<{ label: string; slot: number }>,
  isDark = false,
): ChartConfig {
  return {
    type,
    data,
    xAxis: 'date',
    yAxis: series.map((s) => s.label),
    colors: series.map((s) => slotColor(s.slot, isDark)),
    stacked: series.length > 1,
  };
}

// One series per surface group with traffic in range; slots are fixed per
// group so hues match across the conversations and token charts. The default
// covers a period refetch answered by a pre-surface server mid-rollout, whose
// response has no tokensBySurface: an empty chart beats a render crash.
function surfaceChart(points: SurfaceTrendPoint[] = [], isDark = false): ChartConfig {
  const groups = activeGroups(points);
  return trendChart(
    'bar',
    points.map((p) => ({ date: p.date, ...Object.fromEntries(groups.map((g) => [g, p[g]])) })),
    groups.map((g) => ({ label: g, slot: SURFACE_GROUP_SLOTS[g] })),
    isDark,
  );
}

function UsageChart({ config, formatValue }: { config: ChartConfig; formatValue?: (n: number) => string }) {
  const isMobile = useIsMobile();
  return (
    <div className="h-[220px]">
      <ShadcnChart config={config} compact={isMobile} surface="var(--card)" formatValue={formatValue} />
    </div>
  );
}

type Period = 'day' | 'week' | 'month';
const PERIOD_RANGE: Record<Period, number> = { day: 30, week: 12, month: 12 };

// Human labels for each complexity tier. The hour figures themselves come from
// BASE_HOURS so this explanation can never drift from the actual calculation.
const TIER_LABELS: Array<{ key: keyof typeof BASE_HOURS; label: string }> = [
  { key: 'trivial', label: 'Simple lookup — one straightforward query' },
  { key: 'standard', label: 'Standard analysis — a few queries, joins, a chart' },
  { key: 'involved', label: 'Involved — multiple sources, iteration, transforms' },
  { key: 'complex', label: 'Complex — Python/stats/modeling, many iterations' },
];

/** Methodology explainer shown behind the info icon on the headline. */
function TimeSavedInfo() {
  return (
    // A Popover, not a Tooltip: Radix tooltips open on hover/focus and are
    // dismissed by pointerdown, so on touch this content — the only explanation
    // of how the headline number is derived — could not be opened at all.
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="How analyst time saved is calculated"
          className="flex size-9 items-center justify-center -m-2 sm:size-auto sm:m-0 text-muted-foreground hover:text-foreground focus:outline-none"
        >
          <Info className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="w-[min(24rem,calc(100vw-2rem))] text-left text-xs whitespace-normal space-y-2 py-3">
        <p className="font-semibold">How this is calculated</p>
        <p>
          Every completed conversation is reviewed by an AI judge that classifies the analytical
          work: whether it was a genuine analytics task, whether the user got a usable answer, and
          how complex it was. No hours are guessed — the classification is converted to hours by a
          fixed rate card.
        </p>
        <p>Estimated time for a data analyst to produce the same answer by hand:</p>
        <ul className="space-y-0.5">
          {TIER_LABELS.map(({ key, label }) => (
            <li key={key} className="flex justify-between gap-3">
              <span>{label}</span>
              <span className="font-semibold tabular-nums whitespace-nowrap">~{BASE_HOURS[key]}h</span>
            </li>
          ))}
        </ul>
        <p className="opacity-80">
          Partial answers count at {Math.round(QUALITY_MULTIPLIER.partial * 100)}% credit; failed or
          non-analytical chats count as zero. Figures are deliberately conservative and tuned against
          real conversations.
        </p>
      </PopoverContent>
    </Popover>
  );
}

export function UsageDashboard({ data: initial }: { data: UsageData }) {
  const [period, setPeriod] = useState<Period>('day');
  const [data, setData] = useState<UsageData>(initial);
  const [loading, setLoading] = useState(false);
  const isDark = useTheme().resolvedTheme === 'dark';
  // Tick thinning is a narrow-viewport concession only; desktop keeps Recharts'
  // own tick behaviour untouched.

  async function fetchData(p: Period, updateSummary = false) {
    setLoading(true);
    try {
      const res = await fetch(`/api/usage?period=${p}&range=${PERIOD_RANGE[p] * (p === 'day' ? 1 : 7)}`);
      if (res.ok) {
        const json = await res.json();
        setData((prev) => ({
          summary: updateSummary ? json.summary : prev.summary,
          viewerSummary: updateSummary ? json.viewerSummary : prev.viewerSummary,
          spendSummary: updateSummary ? json.spendSummary : prev.spendSummary,
          timeSaved: updateSummary ? json.timeSaved : prev.timeSaved,
          // Unlike the fixed-window summaries above, CSAT is computed over the
          // selected period, so it refetches on every period change, not just
          // the Refresh button.
          csat: json.csat,
          trends: json.trends,
          topUsers: json.topUsers,
        }));
      }
    } finally {
      setLoading(false);
    }
  }

  async function handlePeriodChange(p: Period) {
    setPeriod(p);
    await fetchData(p);
  }

  async function handleRefresh() {
    await fetchData(period, true);
  }

  const { summary, viewerSummary, timeSaved, csat, spendSummary, trends, topUsers } = data;
  const unpricedModels = [...new Set([...(spendSummary?.unpricedModels ?? []), ...(trends.spend?.unpricedModels ?? [])])];
  const workTime = fmtWorkTime(timeSaved.hoursAllTime);

  return (
    <div className="space-y-6">
      {/* Headline: analyst time saved by self-serve analytics */}
      <Card>
        <CardContent className="py-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
                <span>Analyst time saved</span>
                <TimeSavedInfo />
              </div>
              <div className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-foreground">
                {workTime ?? 'None yet'}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Estimated data-analyst time displaced by self-serve conversations, all time. Counted in
                working time — 8-hour days, 5-day weeks.
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3 w-full sm:flex sm:w-auto sm:gap-6">
              <div className="text-right">
                <div className="text-xs text-muted-foreground">Yesterday</div>
                <div className="text-xl font-semibold text-foreground">{fmtHours(timeSaved.hoursYesterday)}</div>
              </div>
              <div className="text-right">
                <div className="text-xs text-muted-foreground">Last 7 days</div>
                <div className="text-xl font-semibold text-foreground">{fmtHours(timeSaved.hoursWeek)}</div>
              </div>
              <div className="text-right">
                <div className="text-xs text-muted-foreground">Last 30 days</div>
                <div className="text-xl font-semibold text-foreground">{fmtHours(timeSaved.hoursMonth)}</div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Row 1: Summary cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Active Users</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Today (DAU)</span>
                <span className="font-semibold">{fmt(summary.dau)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">This week (WAU)</span>
                <span className="font-semibold">{fmt(summary.wau)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">This month (MAU)</span>
                <span className="font-semibold">{fmt(summary.mau)}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Active Viewers</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Today (DAV)</span>
                <span className="font-semibold">{fmt(viewerSummary.dav)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">This week (WAV)</span>
                <span className="font-semibold">{fmt(viewerSummary.wav)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">This month (MAV)</span>
                <span className="font-semibold">{fmt(viewerSummary.mav)}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Conversations</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Today</span>
                <span className="font-semibold">{fmt(summary.conversationsToday)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">This week</span>
                <span className="font-semibold">{fmt(summary.conversationsWeek)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">This month</span>
                <span className="font-semibold">{fmt(summary.conversationsMonth)}</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Estimated Spend</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              {[
                { label: 'Today', usd: spendSummary?.spendToday, tokens: summary.tokensToday },
                { label: 'This week', usd: spendSummary?.spendWeek, tokens: summary.tokensWeek },
                { label: 'This month', usd: spendSummary?.spendMonth, tokens: summary.tokensMonth },
              ].map((row) => (
                <div key={row.label} className="flex justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">{row.label}</span>
                  <span>
                    {row.usd !== undefined && <span className="font-semibold">{fmtUsd(row.usd)}</span>}
                    <span className={row.usd !== undefined ? 'ml-1.5 text-xs text-muted-foreground' : 'font-semibold'}>
                      {fmt(row.tokens)}
                      {row.usd !== undefined && ' tokens'}
                    </span>
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              At Anthropic API list prices; Bedrock bills its own rates.
              {unpricedModels.length > 0 && ` No price for ${unpricedModels.join(', ')} (left out).`}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Row 2: Period tabs + refresh */}
      <div className="flex items-center justify-between">
        <Tabs value={period} onValueChange={(v) => handlePeriodChange(v as Period)}>
          <TabsList>
            <TabsTrigger value="day">Day</TabsTrigger>
            <TabsTrigger value="week">Week</TabsTrigger>
            <TabsTrigger value="month">Month</TabsTrigger>
          </TabsList>
        </Tabs>
        <Button variant="outline" size="sm" onClick={handleRefresh} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {/* Row 3: Trend charts */}
      <div className={`grid grid-cols-1 md:grid-cols-2 gap-4 transition-opacity ${loading ? 'opacity-50' : ''}`}>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">Active Users</CardTitle>
          </CardHeader>
          <CardContent>
            <UsageChart
              config={trendChart('line', trends.users.map((p) => ({ date: p.date, Users: p.count })), [{ label: 'Users', slot: 0 }])}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">Active Viewers</CardTitle>
          </CardHeader>
          <CardContent>
            <UsageChart
              config={trendChart('line', trends.viewers.map((p) => ({ date: p.date, Viewers: p.count })), [{ label: 'Viewers', slot: 1 }])}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">Conversations by Surface</CardTitle>
          </CardHeader>
          <CardContent>
            <UsageChart config={surfaceChart(trends.conversations, isDark)} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">Analyst Hours Saved</CardTitle>
          </CardHeader>
          <CardContent>
            <UsageChart
              config={trendChart(
                'bar',
                trends.hoursSaved.map((p) => ({ date: p.date, 'Hours saved': p.hours })),
                [{ label: 'Hours saved', slot: 1 }],
              )}
              formatValue={fmtHours}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">Token Usage</CardTitle>
          </CardHeader>
          <CardContent>
            <UsageChart
              config={trendChart(
                'bar',
                trends.tokens.map((p) => ({ date: p.date, Input: p.inputTokens, Output: p.outputTokens, Cache: p.cacheTokens })),
                [{ label: 'Input', slot: 0 }, { label: 'Output', slot: 2 }, { label: 'Cache', slot: 3 }],
              )}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">Token Usage by Surface</CardTitle>
          </CardHeader>
          <CardContent>
            <UsageChart config={surfaceChart(trends.tokensBySurface, isDark)} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">Estimated Spend</CardTitle>
          </CardHeader>
          <CardContent>
            <UsageChart
              config={trendChart(
                'bar',
                (trends.spend?.byKind ?? []).map((p) => ({
                  date: p.date,
                  Input: p.input,
                  Output: p.output,
                  'Cache write': p.cacheWrite,
                  'Cache read': p.cacheRead,
                })),
                [
                  { label: 'Input', slot: 0 },
                  { label: 'Output', slot: 2 },
                  { label: 'Cache write', slot: 3 },
                  { label: 'Cache read', slot: 4 },
                ],
              )}
              formatValue={fmtUsd}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">Estimated Spend by Surface</CardTitle>
          </CardHeader>
          <CardContent>
            {/* Calls outside a run (prompt routing, the nightly judge) have no surface, so
                this sums to a little less than the chart beside it. */}
            <UsageChart config={surfaceChart(trends.spend?.bySurface, isDark)} formatValue={fmtUsd} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">MCP Users</CardTitle>
          </CardHeader>
          <CardContent>
            <UsageChart
              config={trendChart('line', trends.mcpUsers.map((p) => ({ date: p.date, Users: p.count })), [{ label: 'Users', slot: 4 }])}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">MCP Tool Calls</CardTitle>
          </CardHeader>
          <CardContent>
            <UsageChart
              config={trendChart('line', trends.mcpCalls.map((p) => ({ date: p.date, Calls: p.count })), [{ label: 'Calls', slot: 5 }])}
            />
          </CardContent>
        </Card>
      </div>

      {/* CSAT: score covers every response in the selected period (an
          aggregate COUNT, not a capped fetch); the table below is a
          follow-up list of what's driving the score down, so it only shows
          negative ratings, capped independently of the score itself. */}
      <Card className={loading ? 'opacity-50' : ''}>
        <CardHeader>
          <CardTitle className="text-sm font-medium">CSAT</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-4">
            <span className="text-3xl font-bold tracking-tight">
              {csat.score === null ? '—' : `${Math.round(csat.score)}%`}
            </span>
            <span className="text-xs text-muted-foreground">
              {csat.positiveCount} 👍 / {csat.totalCount - csat.positiveCount} 👎 · {fmt(csat.totalCount)} responses
            </span>
          </div>
          {/* No table at all when nothing negative came in: an empty grid with a
              placeholder row took up the card for no information. */}
          {csat.negativeResponses.length === 0 ? (
            <div className="text-xs text-muted-foreground">No negative feedback in this period</div>
          ) : (
            <>
              <div className="text-xs font-medium text-muted-foreground mb-2">Negative feedback</div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full min-w-[480px] text-sm">
                  <thead>
                    <tr className="border-b text-muted-foreground">
                      <th className="text-left py-2 pr-4 font-medium">User</th>
                      <th className="text-left py-2 px-4 font-medium">Conversation</th>
                      <th className="text-left py-2 pl-4 font-medium">Comment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {csat.negativeResponses.map((r, i) => (
                      <tr key={`${r.sessionId}-${r.messageId}-${i}`} className="border-b last:border-0">
                        <td className="py-2 pr-4 whitespace-nowrap">{r.email}</td>
                        <td className="py-2 px-4 max-w-[240px] truncate">
                          <Link
                            href={r.messageId ? `/chat/${r.sessionId}#message-${r.messageId}` : `/chat/${r.sessionId}`}
                            className="text-primary-text hover:underline"
                          >
                            {r.sessionTitle || r.sessionId}
                          </Link>
                        </td>
                        <td className="py-2 pl-4 max-w-[320px] truncate text-muted-foreground">{r.comment ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Row 4: Top users table */}
      <Card className={loading ? 'opacity-50' : ''}>
        <CardHeader>
          <CardTitle className="text-sm font-medium">Top 25 Users (last 30 days)</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="text-left py-2 pr-4 font-medium">Email</th>
                  <th className="text-right py-2 px-4 font-medium">Turns</th>
                  <th className="text-right py-2 px-4 font-medium">MCP Turns</th>
                  <th className="text-right py-2 px-4 font-medium">Total Tokens</th>
                  <th className="text-right py-2 px-4 font-medium">Avg Tokens/Turn</th>
                  <th className="text-right py-2 pl-4 font-medium">Est. Spend</th>
                </tr>
              </thead>
              <tbody>
                {topUsers.map((u) => (
                  <tr key={u.email} className="border-b last:border-0">
                    <td className="py-2 pr-4 font-medium">{u.email}</td>
                    <td className="text-right py-2 px-4">{fmt(u.runs)}</td>
                    <td className="text-right py-2 px-4">{fmt(u.mcpRuns)}</td>
                    <td className="text-right py-2 px-4">{fmt(u.totalTokens)}</td>
                    <td className="text-right py-2 px-4">{fmt(u.avgTokensPerRun)}</td>
                    <td className="text-right py-2 pl-4">{u.spendUsd === undefined ? '—' : fmtUsd(u.spendUsd)}</td>
                  </tr>
                ))}
                {topUsers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-4 text-center text-muted-foreground">
                      No data yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
