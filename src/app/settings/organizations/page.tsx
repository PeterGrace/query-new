import { signedInSession } from '@/lib/auth/signed-in-session';
import { notFound, redirect } from 'next/navigation';
import { OrganizationsManager } from '@/components/orgs/OrganizationsManager';
import { AppShell } from '@/components/layout/AppShell';
import { BackLink } from '@/components/layout/BackLink';
import { isMultiTenant } from '@/lib/orgs/platform';
import { settingsHref } from '../tabs';

export const dynamic = 'force-dynamic';

export default async function OrganizationsPage() {
  const session = await signedInSession();
  if (!session?.user) redirect('/login');
  if (!isMultiTenant()) notFound();

  return (
    <AppShell>
      <div className="scrollbar-stable flex-1 overflow-y-auto overflow-x-hidden">
        <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-6">
          <div className="space-y-1">
            <BackLink href={settingsHref('organization')}>Settings</BackLink>
            <h1 className="text-3xl font-bold">Your organizations</h1>
          </div>
          <OrganizationsManager />
        </div>
      </div>
    </AppShell>
  );
}
