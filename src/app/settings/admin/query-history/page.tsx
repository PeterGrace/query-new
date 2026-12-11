import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { QueryHistory } from '@/components/settings/QueryHistory';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function QueryHistoryPage() {
  await requireAdminPage('/settings/admin/query-history');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Query history</CardTitle>
        <CardDescription>
          Every warehouse query run in this organization, newest first, with its full SQL: who ran it, from where, how many rows came back and how long it took. Only admins see this page.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <QueryHistory />
      </CardContent>
    </Card>
  );
}
