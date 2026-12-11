import { AppShell } from '@/components/layout/AppShell';
import { BackLink } from '@/components/layout/BackLink';
import { OrgConfigDrafter } from '@/components/settings/OrgConfigDrafter';
import { requireAdminPage } from '../admin/access';

export const dynamic = 'force-dynamic';

export default async function OnboardingSettingsPage() {
  await requireAdminPage('/settings/onboarding');

  return (
    <AppShell>
      <div className="scrollbar-stable flex-1 overflow-y-auto overflow-x-hidden">
        <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-6">
          <div className="space-y-1">
            <BackLink href="/settings/admin">Admin</BackLink>
            <h1 className="text-3xl font-bold">Draft org config</h1>
            <p className="text-sm text-muted-foreground">
              A first org config drafted from your warehouse, for you to review.
            </p>
          </div>
          <OrgConfigDrafter />
        </div>
      </div>
    </AppShell>
  );
}
