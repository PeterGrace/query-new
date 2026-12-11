import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DatabaseTabs } from '@/components/settings/DatabaseTabs';
import { requireAdminPage } from '../../access';

export const dynamic = 'force-dynamic';

export default async function EditDatabasePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage('/settings/admin/databases');
  const { id } = await params;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Edit database</CardTitle>
        <CardDescription>Changes apply from the next query. Test before saving.</CardDescription>
      </CardHeader>
      <CardContent>
        <DatabaseTabs connectionId={decodeURIComponent(id)} />
      </CardContent>
    </Card>
  );
}
