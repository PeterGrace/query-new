import { z } from 'zod';
import { SecretRefSchema } from '../../org-config/secret-ref.ts';
import type { ConnectionSpec } from './spec.ts';

const PROJECT_ID = /^(?:[a-z][a-z0-9.-]*[a-z0-9]:)?[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const DATASET_ID = /^[A-Za-z0-9_]{1,1024}$/;

const LOCATION = /^(?:US|EU|[a-z]+-[a-z]+[0-9]+)$/i;

/** 10 GiB: BigQuery's console calls it 10 GB. */
export const DEFAULT_MAXIMUM_BYTES_BILLED = 10 * 1024 ** 3;

export interface DatasetRef {
  project: string;
  dataset: string;
}

export const isProjectId = (id: string) => PROJECT_ID.test(id);

/** 'dataset' (in `defaultProject`) or 'project.dataset'; null when either part is not a valid id. */
export function parseDatasetEntry(entry: string, defaultProject: string): DatasetRef | null {
  const dot = entry.lastIndexOf('.');
  const project = dot === -1 ? defaultProject : entry.slice(0, dot);
  const dataset = entry.slice(dot + 1);
  return PROJECT_ID.test(project) && DATASET_ID.test(dataset) ? { project, dataset } : null;
}

export const BigQuerySettingsSchema = z
  .strictObject({
    projectId: z
      .string()
      .trim()
      .regex(PROJECT_ID, 'Must be a Google Cloud project id, e.g. "acme-analytics"')
      .describe('Billing project: queries run as jobs here and are billed to it. Its id, e.g. "acme-analytics", not its display name.'),
    location: z
      .string()
      .trim()
      .regex(LOCATION, 'Must be "US", "EU" or a region such as "us-east1"')
      .describe('Where the datasets live: "US", "EU" or a region such as "us-east1". Every configured dataset must be in it.'),
    datasets: z
      .array(z.string().trim().min(1))
      .min(1)
      .describe('Datasets the agent may answer from: "dataset" in the billing project, or "project.dataset" for another project. Listing and describing tables stay inside them.'),
    maximumBytesBilled: z
      .number()
      .int()
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .default(DEFAULT_MAXIMUM_BYTES_BILLED)
      .describe('Most bytes one query may scan (and bill). Queries estimated above it are refused before they run. Default 10737418240 (10 GB).'),
    auth: z
      .strictObject({
        mode: z.literal('service-account-json').describe('Sign in with a service-account JSON key.'),
        // env: allowed, unlike the engines whose host is set here: the key goes only to Google's endpoints (see `host` below).
        secretRef: SecretRefSchema.describe('Secret reference holding the whole service-account JSON key file: "env:NAME" or "secret:NAME".'),
      })
      .describe('How to sign in.'),
  })
  .superRefine((settings, ctx) => {
    settings.datasets.forEach((entry, i) => {
      if (!parseDatasetEntry(entry, settings.projectId)) {
        ctx.addIssue({ code: 'custom', path: ['datasets', i], message: `"${entry}" is not "dataset" or "project.dataset" (dataset ids: letters, digits and _)` });
      }
    });
  });

export type BigQuerySettings = z.infer<typeof BigQuerySettingsSchema>;

export const bigQueryConnection = {
  type: 'bigquery',
  label: 'BigQuery',
  settingsSchema: BigQuerySettingsSchema,
  secretRefs: (settings) => ({ credentials: settings.auth.secretRef }),
  // Google's endpoints only: the key's client_email and private_key are all clientOptions passes on, so no setting names a host.
  host: () => null,
  hostKey: null,
} satisfies ConnectionSpec<typeof BigQuerySettingsSchema>;
