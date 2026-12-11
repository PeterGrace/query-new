import type { PackConnectorConfig } from '@/lib/agent/connectors/pack';

// A neutral org pack's connector config, for tests of what the app does with
// any pack's integrations, whatever pack the build compiles in:
// vi.mock('#org-pack/connector-config', () => import('…/__fixtures__/example-pack-config')).
// exampleDb's secret holds a Postgres URL. exampleApi sends its key to its URL,
// so a "secret:" URL needs a "secret:" key: refused on save, turned off on read.

function isUnsafeKeyRef(s: { enabled?: unknown; urlRef?: unknown; keyRef?: unknown }): boolean {
  return s.enabled !== false && typeof s.urlRef === 'string' && s.urlRef.startsWith('secret:') && typeof s.keyRef === 'string' && !s.keyRef.startsWith('secret:');
}

export const PACK_CONNECTOR_CONFIG: PackConnectorConfig = {
  integrations: {
    exampleDb: {
      schema: ({ z, enabledFlag, SecretRefSchema, requireWhenEnabled }) =>
        z.strictObject({ enabled: enabledFlag, connectionStringRef: SecretRefSchema.optional() }).superRefine(requireWhenEnabled(['connectionStringRef'])),
      docs: 'Example pack connector: a Postgres database.',
      description: { title: 'Example DB', summary: 'Lets the agent read the example database.', howItWorks: ['Read-only.'] },
      setupSteps: ['Click Test, then Save.'],
      secretUrl: { field: 'connectionStringRef', host: 'postgres' },
    },
    exampleApi: {
      schema: ({ z, enabledFlag, nonEmpty, SecretRefSchema, requireWhenEnabled }) =>
        z
          .strictObject({ enabled: enabledFlag, urlRef: SecretRefSchema.optional(), keyRef: SecretRefSchema.optional(), allowedTables: z.array(nonEmpty).default([]) })
          .superRefine(requireWhenEnabled(['urlRef', 'keyRef']))
          .superRefine((s, ctx) => {
            if (isUnsafeKeyRef(s)) ctx.addIssue({ code: 'custom', path: ['keyRef'], message: 'Must be a "secret:NAME" ref when urlRef is' });
          }),
      docs: 'Example pack connector: an HTTP API.',
      description: { title: 'Example API', summary: 'Lets the agent read the example API.', howItWorks: ['Read-only.'] },
      setupSteps: ['Click Test, then Save.'],
      secretUrl: { field: 'urlRef', host: 'url' },
      offOnRead: (s, { SecretRefSchema }) =>
        (s.enabled === undefined || typeof s.enabled === 'boolean') && [s.urlRef, s.keyRef].every((ref) => SecretRefSchema.safeParse(ref).success) && isUnsafeKeyRef(s)
          ? 'turned off: a "secret:" urlRef needs a "secret:" keyRef; save it with a "secret:NAME" ref'
          : undefined,
    },
  },
  dashboardSurface: [],
};
