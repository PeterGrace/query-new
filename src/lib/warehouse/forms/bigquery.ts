import { BigQuerySettingsSchema } from '../settings/bigquery.ts';
import { defineConnectionForm, type PastedConnection } from './form.ts';

/**
 * A service-account JSON key file: its project_id fills the billing project, and
 * the whole file, as pasted, is the secret. A file without project_id and
 * client_email, or of another type (authorized_user), isn't a service-account key.
 */
export function parseServiceAccountKey(pasted: string): PastedConnection | null {
  let key: unknown;
  try {
    key = JSON.parse(pasted);
  } catch {
    return null;
  }
  if (!key || typeof key !== 'object' || Array.isArray(key)) return null;
  const { type, project_id: projectId, client_email: clientEmail } = key as Record<string, unknown>;
  if ((type !== undefined && type !== 'service_account') || typeof projectId !== 'string' || !projectId || typeof clientEmail !== 'string' || !clientEmail) return null;
  return { values: { projectId, 'auth.mode': 'service-account-json' }, secret: pasted };
}

export const bigQueryForm = defineConnectionForm({
  type: 'bigquery',
  settingsSchema: BigQuerySettingsSchema,
  fields: [
    { key: 'projectId', label: 'Billing project', kind: 'text', placeholder: 'acme-analytics', help: "The project queries run and are billed in: its id, not its display name." },
    { key: 'location', label: 'Location', kind: 'text', placeholder: 'US', help: 'Where the datasets live: US, EU or a region such as us-east1.' },
    {
      key: 'datasets',
      label: 'Datasets',
      kind: 'text',
      placeholder: 'analytics',
      help: 'Datasets the agent may answer from: "dataset" in the billing project, or "project.dataset" for another.',
    },
    { key: 'maximumBytesBilled', label: 'Most bytes per query', kind: 'number', help: 'Queries estimated to scan more are refused before they run. Default 10 GB.' },
    { key: 'auth.mode', label: 'Sign in with', kind: 'select', optionLabels: { 'service-account-json': 'Service-account JSON key' }, help: 'How the connection signs in.' },
    { key: 'auth.secretRef', label: 'Service-account key', kind: 'secret', help: 'The whole service-account JSON key file, stored as an org secret.' },
  ],
  pasteHint: 'The service-account JSON key file: its project becomes the billing project, the whole file the key',
  parse: parseServiceAccountKey,
});
