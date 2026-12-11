import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DatabasesList } from '@/components/settings/DatabasesList';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function DatabasesSettingsPage() {
  await requireAdminPage('/settings/admin/databases');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Databases</CardTitle>
        <CardDescription>Connections the SQL tools run on. Changes apply from the next query.</CardDescription>
      </CardHeader>
      <CardContent>
        <DatabasesList />
      </CardContent>
    </Card>
  );
}
