import { signedInSession } from '@/lib/auth/signed-in-session';
import { redirect } from 'next/navigation';
import { ScheduledQueryList } from '@/components/scheduled-queries/ScheduledQueryList';
import { AppShell } from '@/components/layout/AppShell';
import { BackLink } from '@/components/layout/BackLink';
import { settingsHref } from '../tabs';

export const dynamic = 'force-dynamic';

export default async function ScheduledQueriesPage({ searchParams }: { searchParams: Promise<{ history?: string | string[] }> }) {
  const session = await signedInSession();
  if (!session?.user) redirect('/login');
  const { history: historyParam } = await searchParams;
  // A repeated ?history= arrives as an array; open the first rather than none.
  const history = Array.isArray(historyParam) ? historyParam[0] : historyParam;

  return (
    <AppShell>
      <div className="scrollbar-stable flex-1 overflow-y-auto overflow-x-hidden">
        <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-6">
          <div className="space-y-1">
            <BackLink href={settingsHref('data')}>Settings</BackLink>
            <h1 className="text-3xl font-bold">Scheduled Queries</h1>
          </div>
          <ScheduledQueryList openHistoryFor={history} />
        </div>
      </div>
    </AppShell>
  );
}
