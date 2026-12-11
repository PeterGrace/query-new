import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { BrandingSettings } from '@/components/settings/BrandingSettings';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function BrandingSettingsPage() {
  await requireAdminPage('/settings/admin/branding');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Branding</CardTitle>
        <CardDescription>
          Your product name, logo, favicon and colours. Saved changes show on every page&apos;s next load, without a
          restart. Replacing an image that is already uploaded takes effect without a Save; browsers may keep the old
          one for up to five minutes.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <BrandingSettings />
      </CardContent>
    </Card>
  );
}
