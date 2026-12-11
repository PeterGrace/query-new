import { requireAdminPage } from '@/app/settings/admin/access';
import { UsageDashboard } from './UsageDashboard';
import {
  getUsageSummary,
  getUserTrend,
  getConversationTrend,
  getTokenTrend,
  getTokenSurfaceTrend,
  getTopUsers,
  getViewerSummary,
  getViewerTrend,
  getTimeSavedSummary,
  getTimeSavedTrend,
  getMcpUserTrend,
  getMcpCallTrend,
  getCsatSummary,
  getSpendSummary,
  getSpendTrend,
  getUserSpend,
  withUserSpend,
  getReliabilityStats,
} from '@/lib/db/usage-queries';
import { AppShell } from '@/components/layout/AppShell';
import { BackLink } from '@/components/layout/BackLink';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { formatRate as pct } from '@/lib/db/reliability-core';
import { getOrgRunLimitStatus } from '@/lib/agent/org-run-limits';
import { getOrgWarehouseLimitStatus } from '@/lib/warehouse/warehouse-limits';
import { OrgLimitsCard } from './OrgLimitsCard';
import { connectionUsageRows, connectionUsageSince } from '@/lib/warehouse/connection-usage';
import { ConnectionUsageCard } from './ConnectionUsageCard';

export const dynamic = 'force-dynamic';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The org's warehouse usage per connection over the last 30 days; null when it couldn't be read. */
async function lastMonthConnectionUsage(orgId: string) {
  try {
    return connectionUsageRows(await connectionUsageSince(orgId, new Date(Date.now() - 30 * DAY_MS)));
  } catch (err) {
    console.error('[usage] connection usage failed:', err);
    return null;
  }
}

export default async function UsagePage() {
  const admin = await requireAdminPage('/usage');
  const orgId = admin.orgId;

  const [summary, users, conversations, tokens, tokensBySurface, topUsers, viewerSummary, viewers, timeSaved, hoursSaved, mcpUsers, mcpCalls, csat, spendSummary, spend, userSpend, reliability, limitStatus, warehouseLimitStatus, connectionUsage] = await Promise.all([
    getUsageSummary(orgId),
    getUserTrend(orgId, 'day', 30),
    getConversationTrend(orgId, 'day', 30),
    getTokenTrend(orgId, 'day', 30),
    getTokenSurfaceTrend(orgId, 'day', 30),
    getTopUsers(orgId, 30),
    getViewerSummary(orgId),
    getViewerTrend(orgId, 'day', 30),
    getTimeSavedSummary(orgId),
    getTimeSavedTrend(orgId, 'day', 30),
    getMcpUserTrend(orgId, 'day', 30),
    getMcpCallTrend(orgId, 'day', 30),
    getCsatSummary(orgId, 30),
    getSpendSummary(orgId),
    getSpendTrend(orgId, 'day', 30),
    getUserSpend(orgId, 30),
    // A failing diagnostic query must not take down the whole dashboard.
    getReliabilityStats(orgId, '24h').catch((err) => {
      console.error('[usage] reliability stats failed:', err);
      return null;
    }),
    getOrgRunLimitStatus(orgId).catch((err) => {
      console.error('[usage] org limit status failed:', err);
      return null;
    }),
    getOrgWarehouseLimitStatus(orgId).catch((err) => {
      console.error('[usage] warehouse limit status failed:', err);
      return null;
    }),
    lastMonthConnectionUsage(orgId),
  ]);

  return (
    <AppShell>
      <div className="scrollbar-stable flex-1 overflow-y-auto overflow-x-hidden">
        <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
          <div className="space-y-1">
            <BackLink href="/settings/admin">Admin</BackLink>
            <h1 className="text-3xl font-bold">Usage Dashboard</h1>
          </div>

          <UsageDashboard
            data={{
              summary,
              viewerSummary,
              timeSaved,
              csat,
              spendSummary,
              trends: { users, conversations, tokens, tokensBySurface, spend, viewers, hoursSaved, mcpUsers, mcpCalls },
              topUsers: withUserSpend(topUsers, userSpend),
            }}
          />

          <Card>
            <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm">
                <p className="font-medium">Inference reliability (last 24 hours)</p>
                <p className="text-muted-foreground">
                  {!reliability
                    ? 'Unavailable (see server logs)'
                    : [
                        reliability.runs.successRate === null
                          ? 'No finished runs'
                          : `Runs ${pct(reliability.runs.successRate)} succeeded (${reliability.runs.failed} failed)`,
                        reliability.totals.attemptSuccessRate === null
                          ? 'no agent calls'
                          : `agent calls ${pct(reliability.totals.attemptSuccessRate)} succeeded`,
                      ].join(', ')}
                </p>
              </div>
              <Button asChild variant="outline" size="sm" className="self-start sm:self-auto">
                <Link href="/usage/reliability">
                  View details <ChevronRight />
                </Link>
              </Button>
            </CardContent>
          </Card>

          <OrgLimitsCard status={limitStatus} warehouse={warehouseLimitStatus} />

          <ConnectionUsageCard rows={connectionUsage} />
        </div>
      </div>
    </AppShell>
  );
}
