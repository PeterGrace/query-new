import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { OrgConfigHistory } from '@/components/settings/OrgConfigHistory';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function ConfigHistoryPage() {
  await requireAdminPage('/settings/admin/history');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Config history</CardTitle>
        <CardDescription>
          Every saved version of the org config, who saved it and what changed. Restoring a version saves it again as
          the newest one.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <OrgConfigHistory />
      </CardContent>
    </Card>
  );
}
