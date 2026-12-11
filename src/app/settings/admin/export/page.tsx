import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ORG_EXPORT_FILE_LIMITS } from '@/lib/orgs/export';
import { requireAdminPage } from '../access';

export const dynamic = 'force-dynamic';

// The download link's refusals come back here as ?error= (src/app/api/admin/org-export/route.ts).
const ERRORS: Record<string, string> = {
  busy: 'An export of this organization is already running. Try again when it finishes.',
  server: 'Too many exports are running right now. Try again in a few minutes.',
  owner: 'Only an owner of the organization can export it.',
  audit: 'Could not record the export in the audit log, so nothing was exported. Try again.',
};

const MB = (bytes: number) => `${bytes / (1024 * 1024)} MB`;

export default async function ExportPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  await requireAdminPage('/settings/admin/export');
  const { error } = await searchParams;
  const message = typeof error === 'string' ? ERRORS[error] : undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Export data</CardTitle>
        <CardDescription>
          Download everything this organization has made, as one gzipped JSON-lines file: the current config files,
          members, dashboards with their widgets and versions, papers, decks, apps with their saved queries, scheduled
          queries, every conversation with its messages and charts, labels, agent memories, and the custom fonts and
          brand assets uploaded (described, without the files). Secrets are listed by name only; their values are never
          exported. One export runs at a time, and each is recorded in the audit log.
        </CardDescription>
        <CardDescription>
          Download with files to include the uploaded files themselves (paper images, deck images, also the ones only an
          earlier deck version still has, deck theme logos, fonts and brand assets), up to {MB(ORG_EXPORT_FILE_LIMITS.maxFileBytes)} each and {MB(ORG_EXPORT_FILE_LIMITS.maxTotalBytes)} in
          all. The file&apos;s last line counts any left out.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <a href="/api/admin/org-export">Download export</a>
          </Button>
          <Button asChild variant="outline">
            <a href="/api/admin/org-export?files=1">Download with files</a>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
