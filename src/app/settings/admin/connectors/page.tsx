import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConnectorSettings } from '@/components/settings/ConnectorSettings';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function ConnectorsSettingsPage() {
  await requireAdminPage('/settings/admin/connectors');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connectors</CardTitle>
        <CardDescription>
          The services the agent can read from. A connector that isn&apos;t set up, or is disabled, gives the agent no
          tools. Changes apply from the next run.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ConnectorSettings />
      </CardContent>
    </Card>
  );
}
