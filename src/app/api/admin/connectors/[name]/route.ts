import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditEventBestEffort } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { setIntegrationInOrgYaml, ConnectorYamlEditError, validateIntegrationSettings } from '@/lib/org-config/connector-form';
import { saveCompanyFirst } from '@/lib/org-config/first-version';
import { OrgConfigError, parseOrgConfigFiles } from '@/lib/org-config/loader';
import { secretUrlHostIssues } from '@/lib/org-config/outbound-hosts';
import { ORG_CONFIG_SCHEMA_VERSION } from '@/lib/org-config/schema';
import { OrgSecretError, resolveSecretRef } from '@/lib/org-config/secrets';
import { hostPolicyForOrg } from '@/lib/orgs/platform';
import { getLatestOrgConfigVersion, saveOrgConfigIfLatest } from '@/lib/org-config/store';
import { editBodySchema, editedSettings, integrationNameOr404, readJson } from '../shared';

// Saves one connector's settings: a new org config version whose org.yaml
// differs from the current one only in integrations.<name>, and only if the
// current version is still the one the page loaded. Secrets never pass
// through here: settings hold "secret:NAME" references, and the values are
// stored with PUT /api/admin/org-secrets/[name]. Connectors read the config
// per run, so a save applies from the next run.

const SaveBodySchema = editBodySchema({
  /** The version the page was loaded from; the save is refused if anyone saved since. */
  expectedVersion: z.number().int().positive(),
});

const STALE = 'The org config was saved by someone else since you opened this page. Reload to see their changes.';

export async function PUT(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;
  const name = integrationNameOr404((await params).name);
  if (name instanceof NextResponse) return name;

  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = SaveBodySchema.safeParse(json.body);
  if (!body.success) {
    return NextResponse.json({ error: 'Body must be {"expectedVersion": number} plus "settings" (object) or "yaml" (string)' }, { status: 400 });
  }
  const { expectedVersion, ...edit } = body.data;
  const settings = editedSettings(edit);
  if (settings instanceof NextResponse) return settings;
  const valid = validateIntegrationSettings(name, settings);
  if (!valid.ok) return NextResponse.json({ error: `Invalid ${name} settings`, issues: valid.issues }, { status: 400 });
  // A secret not set yet is checked when used; a database or decryption error fails the save.
  const resolve = (ref: string) => resolveSecretRef(ref, orgId).catch((err) => (err instanceof OrgSecretError ? null : Promise.reject(err)));
  const hostIssues = await secretUrlHostIssues(name, valid.settings, hostPolicyForOrg(orgId), resolve);
  if (hostIssues.length > 0) return NextResponse.json({ error: `Invalid ${name} settings`, issues: hostIssues }, { status: 400 });

  const row = await getLatestOrgConfigVersion(orgId);
  if (!row) {
    // A first version holding only integrations would switch every connector
    // from the env to the config, turning off those it doesn't list.
    return NextResponse.json(
      { error: saveCompanyFirst('edit connectors here') },
      { status: 409 },
    );
  }
  if (row.version !== expectedVersion) return NextResponse.json({ error: STALE }, { status: 409 });
  if (row.schemaVersion !== ORG_CONFIG_SCHEMA_VERSION) {
    return NextResponse.json(
      { error: `The current org config was saved under schema ${row.schemaVersion}, and this build edits schema ${ORG_CONFIG_SCHEMA_VERSION}. Save it through the org config import instead.` },
      { status: 409 },
    );
  }

  let orgYaml: string;
  try {
    orgYaml = setIntegrationInOrgYaml(row.orgYaml, name, edit);
  } catch (err) {
    if (err instanceof ConnectorYamlEditError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  const files = { orgYaml, semanticYaml: row.semanticYaml, knowledgeMd: row.knowledgeMd };

  let saved: Awaited<ReturnType<typeof saveOrgConfigIfLatest>>;
  try {
    // Strict, as on import: the whole config must validate, not just this connector.
    parseOrgConfigFiles(files);
    // The save refuses what parseOrgConfigFiles doesn't check (outbound hosts, env refs): the same 400.
    saved = await saveOrgConfigIfLatest(orgId, { ...files, actor: admin.email, note: `connector settings: ${name}` }, row.version);
  } catch (err) {
    if (err instanceof OrgConfigError) return NextResponse.json({ error: 'Invalid org config', issues: err.issues }, { status: 400 });
    throw err;
  }
  if (!saved) return NextResponse.json({ error: STALE }, { status: 409 });
  await recordAuditEventBestEffort({ orgId, actorEmail: admin.email, action: 'connector.update', target: name, metadata: { enabled: settings.enabled !== false, version: saved.version } });
  return NextResponse.json({ version: saved.version });
}
