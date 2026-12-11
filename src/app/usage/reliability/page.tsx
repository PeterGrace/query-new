import Link from 'next/link';
import { requireAdminPage } from '@/app/settings/admin/access';
import { AppShell } from '@/components/layout/AppShell';
import { BackLink } from '@/components/layout/BackLink';
import { getReliabilityPage } from '@/lib/db/usage-queries';
import { attemptsOfKindByTime, parseReliabilityWindow, RELIABILITY_WINDOWS } from '@/lib/db/reliability-core';
import { InferenceErrorsPanel } from '../InferenceErrorsPanel';
import { ReliabilityView } from './ReliabilityView';

export const dynamic = 'force-dynamic';


export default async function ReliabilityPage({ searchParams }: { searchParams: Promise<{ window?: string }> }) {
  // Part of the Usage page, so its nav entry's role applies.
  const admin = await requireAdminPage('/usage');
  const orgId = admin.orgId;

  const range = parseReliabilityWindow((await searchParams).window);
  const data = await getReliabilityPage(orgId, range).catch((err) => {
    console.error('[usage/reliability] queries failed:', err);
    return null;
  });

  return (
    <AppShell>
      <div className="scrollbar-stable flex-1 overflow-y-auto overflow-x-hidden">
        <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <BackLink href="/usage">Usage</BackLink>
              <h1 className="text-3xl font-bold">Inference reliability</h1>
              <p className="text-sm text-muted-foreground">
                {data && `As of ${data.asOf} UTC (reload to update). `}Agent calls only: the main agent and sub-agents. Helper calls (route
                classifier, research, memory, Slack summaries) are not counted, and nightly evals (04:00 UTC) use the same
                Bedrock account but are excluded.
              </p>
            </div>
            <nav className="inline-flex rounded-lg bg-muted p-[3px] text-sm" aria-label="Time range">
              {RELIABILITY_WINDOWS.map((w) => (
                <Link
                  key={w}
                  href={`?window=${w}`}
                  aria-current={w === range ? 'page' : undefined}
                  className={`rounded-md px-3 py-1 ${w === range ? 'bg-background shadow-sm' : 'text-muted-foreground'}`}
                >
                  {w === '24h' ? 'Last 24 hours' : 'Last 7 days'}
                </Link>
              ))}
            </nav>
          </div>

          {data ? (
            <>
              <ReliabilityView
                range={range}
                stats={data.stats}
                overloadedByTime={attemptsOfKindByTime(data.report.buckets, 'capacity')}
              />
              <InferenceErrorsPanel
                range={range}
                report={data.report}
                callsMade={data.stats.totals.succeeded + data.stats.totals.failedAttempts}
              />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Reliability data unavailable (see server logs).</p>
          )}
        </div>
      </div>
    </AppShell>
  );
}
