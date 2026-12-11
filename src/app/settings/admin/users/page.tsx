import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminUserSwitcher } from '@/components/admin/AdminUserSwitcher';
import { UserAccessManager } from '@/components/settings/UserAccessManager';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function UsersSettingsPage() {
  await requireAdminPage('/settings/admin/users');

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Users</CardTitle>
          <CardDescription>Roles and access for everyone who has signed in or been added</CardDescription>
        </CardHeader>
        <CardContent>
          <UserAccessManager />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Admin Tools</CardTitle>
          <CardDescription>Switch to another user&apos;s account</CardDescription>
        </CardHeader>
        <CardContent>
          <AdminUserSwitcher />
        </CardContent>
      </Card>
    </>
  );
}
