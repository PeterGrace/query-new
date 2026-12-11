import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfigFilesWorkspace } from '@/components/settings/ConfigFilesWorkspace';
import { configFileDeepLink } from '@/lib/org-config/config-files';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

export default async function ConfigFilesPage({ searchParams }: { searchParams: Promise<{ file?: string | string[]; line?: string | string[] }> }) {
  await requireAdminPage('/settings/admin/files');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Config files</CardTitle>
        <CardDescription>
          The org config as files: knowledge.md, semantic.yaml and org.yaml. View them, or edit one whole file; each save is checked like
          an import and stored as a new version in Config history.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* ?file=semantic.yaml&line=12 (the Semantic layer page's "View in file") opens that tab at that line. */}
        <ConfigFilesWorkspace {...configFileDeepLink(await searchParams)} />
      </CardContent>
    </Card>
  );
}
