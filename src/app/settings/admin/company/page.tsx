import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CompanySignInSettings } from '@/components/settings/CompanySignInSettings';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function CompanySettingsPage() {
  await requireAdminPage('/settings/admin/company');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Company &amp; sign-in</CardTitle>
        <CardDescription>
          Your company name, who may sign in, and how. Changes apply to the next sign-in, without a restart.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <CompanySignInSettings />
      </CardContent>
    </Card>
  );
}
