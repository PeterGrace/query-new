import { eq } from 'drizzle-orm';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DeleteOrganization } from '@/components/settings/DeleteOrganization';
import { db } from '@/lib/db';
import { organizations, SINGLE_ORG_ID } from '@/lib/db/schema';
import { ORG_DELETION_RETENTION_DAYS } from '@/lib/orgs/deletion';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function DeleteOrganizationPage() {
  const { orgId } = await requireAdminPage('/settings/admin/delete');
  const [org] = await db.select({ slug: organizations.slug, name: organizations.name }).from(organizations).where(eq(organizations.id, orgId)).limit(1);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Delete organization</CardTitle>
        <CardDescription>
          Deleting {org?.name ?? 'this organization'} stops it at once for everyone: nobody can open it, its scheduled
          queries stop, and its API tokens, Slack replies and share links stop working. After {ORG_DELETION_RETENTION_DAYS}{' '}
          days everything in it is permanently deleted, its secrets included; until then the deployment&apos;s operators can
          restore it on request. Export its data first if you need a copy. People keep their accounts and their other
          organizations.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {orgId === SINGLE_ORG_ID || !org ? (
          <p className="text-sm text-muted-foreground">This deployment&apos;s own organization can&apos;t be deleted.</p>
        ) : (
          <DeleteOrganization slug={org.slug} />
        )}
      </CardContent>
    </Card>
  );
}
