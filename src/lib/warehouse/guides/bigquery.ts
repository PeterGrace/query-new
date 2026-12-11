import { type BigQuerySettings, type DatasetRef, isProjectId, parseDatasetEntry } from '../settings/bigquery';

/** Domain-scoped project ids (example.com:proj) need hand-edited commands: their service-account emails aren't project@... */
export function domainScopedNote(projects: readonly string[], prefix: string): string[] {
  const scoped = [...new Set(projects.filter((p) => p.includes(':')))];
  return scoped.length > 0
    ? [`${prefix}${scoped.join(', ')} ${scoped.length === 1 ? 'is a domain-scoped project' : 'are domain-scoped projects'}: edit these commands with the real service-account email and resource names before running them.`]
    : [];
}

export const grantViewer = (ref: DatasetRef, email: string) => `GRANT \`roles/bigquery.dataViewer\` ON SCHEMA \`${ref.project}.${ref.dataset}\` TO "serviceAccount:${email}";`;

export function bigQuerySetupGuide(settings: Partial<BigQuerySettings>): string {
  // Pasted into a shell and SQL as is: only a valid project id (letters, digits, - . :) goes in.
  const project = settings.projectId && isProjectId(settings.projectId) ? settings.projectId : '<billing-project>';
  const sa = `qn-reader@${project}.iam.gserviceaccount.com`;
  const refs = (settings.datasets ?? [])
    .map((entry) => parseDatasetEntry(entry, project))
    .filter((r): r is DatasetRef => r !== null);
  const grants = refs.length > 0 ? refs.map((ref) => grantViewer(ref, sa)) : [`GRANT \`roles/bigquery.dataViewer\` ON SCHEMA \`${project}.<dataset>\` TO "serviceAccount:${sa}";`];
  return [
    '### Create a read-only service account',
    '',
    ...domainScopedNote([project, ...refs.map((r) => r.project)], '**Note:** ').flatMap((note) => [note, '']),
    'With gcloud, as a project owner:',
    '',
    '```sh',
    `gcloud iam service-accounts create qn-reader --project=${project} --display-name="query.new (read-only)"`,
    `gcloud projects add-iam-policy-binding ${project} --member=serviceAccount:${sa} --role=roles/bigquery.jobUser`,
    '```',
    '',
    'Then give it read access to each dataset, in the BigQuery console (or `bq query --nouse_legacy_sql`), as a dataset owner:',
    '',
    '```sql',
    ...grants,
    '```',
    '',
    'Create a key and store the whole JSON file as the connection\'s secret:',
    '',
    '```sh',
    `gcloud iam service-accounts keys create qn-reader-key.json --iam-account=${sa}`,
    '```',
    '',
    'Grant nothing else: roles/bigquery.dataEditor, dataOwner, admin, and the basic Editor and Owner roles can all write. jobUser lets it run queries, billed to this project; maximumBytesBilled caps each one.',
    '',
    'Organizations that block key creation (iam.disableServiceAccountKeyCreation) will need Workload Identity Federation, which is not supported yet.',
  ].join('\n');
}
