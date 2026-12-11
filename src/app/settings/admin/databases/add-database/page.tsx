import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConnectionEditor } from '@/components/settings/ConnectionEditor';
import { CONNECTION_TYPES, type ConnectionType } from '@/lib/warehouse/settings';
import { requireAdminPage } from '../../access';

export const dynamic = 'force-dynamic';

// A hyphenated segment, so it can never be a connection id ([id] is a lowercase slug of letters, digits and _).
export default async function AddDatabasePage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  await requireAdminPage('/settings/admin/databases');
  const { type } = await searchParams;
  const initialType = (CONNECTION_TYPES as readonly string[]).includes(type ?? '') ? (type as ConnectionType) : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a database</CardTitle>
        <CardDescription>Pick the engine, connect, test, then describe it for the agent.</CardDescription>
      </CardHeader>
      <CardContent>
        <ConnectionEditor initialType={initialType} />
      </CardContent>
    </Card>
  );
}
