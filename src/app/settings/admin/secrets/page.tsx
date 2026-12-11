import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { OrgSecretsManager } from '@/components/settings/OrgSecretsManager';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function SecretsSettingsPage() {
  await requireAdminPage('/settings/admin/secrets');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Secrets</CardTitle>
        <CardDescription>
          Encrypted passwords and API keys for the whole organization. The org config refers
          to them as <code>secret:NAME</code>. Values can be replaced but never read back.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <OrgSecretsManager />
      </CardContent>
    </Card>
  );
}
