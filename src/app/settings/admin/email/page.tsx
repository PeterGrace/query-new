import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmailSettings } from '@/components/settings/EmailSettings';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function EmailSettingsPage() {
  await requireAdminPage('/settings/admin/email');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Email</CardTitle>
        <CardDescription>
          The sender the app&apos;s email goes out through. Changes apply to the next email, without a restart. Send
          yourself a test to check it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <EmailSettings />
      </CardContent>
    </Card>
  );
}
