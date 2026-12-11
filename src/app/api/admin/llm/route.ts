import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditEventBestEffort } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { PACK_ACTOR } from '@/lib/org-config/bootstrap';
import { saveCompanyFirst } from '@/lib/org-config/first-version';
import { llmSaveIssue } from '@/lib/org-config/llm-checks';
import { LlmFormSchema, LlmYamlEditError, offHostKeyRefusal, setLlmInOrgYaml, storedLlmSection } from '@/lib/org-config/llm-form';
import { OrgConfigError, parseOrgConfigFiles, readStoredOrgConfig } from '@/lib/org-config/loader';
import { ORG_CONFIG_SCHEMA_VERSION, type LlmSection } from '@/lib/org-config/schema';
import { getLatestOrgConfigVersion, saveOrgConfigIfLatest } from '@/lib/org-config/store';
import { usesDeploymentSettings } from '@/lib/orgs/platform';

// Settings → Admin → LLM: read and save org.yaml's `llm` section alone.
// Admin-only, checked on the real session email (impersonation doesn't apply).
// The API key never passes through here: apiKeyRef is a "secret:NAME"
// reference, and the value is stored with PUT /api/admin/org-secrets/[name].
// A save applies to the next run and LLM call without a restart: it NOTIFYs
// every process, which drops the cached org config.

const SaveBodySchema = z.strictObject({
  /** The version the form was loaded from; the save is refused if anyone saved since. */
  expectedVersion: z.number().int().positive(),
  llm: z.unknown(),
});

const STALE = 'The org config was saved by someone else since you opened this page. Reload to see their changes.';

function issuesResponse(error: z.ZodError) {
  return NextResponse.json(
    // Path and message only: zod's issue objects can carry the input.
    { error: 'Invalid LLM settings', issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
    { status: 400 },
  );
}

/**
 * The stored `llm` section (null when none is saved, so the deployment env
 * applies to the deployment's own org and no LLM to any other, or when it
 * doesn't validate: `error` says why), the version it came from (sent back on
 * save), whether that version is the deployment's pack, and whether this org
 * has the deployment's defaults to fall back on (`deploymentDefaults`).
 * Read from the latest row itself rather than the cached config (as
 * getOrgSection would), so the section and the version can't come from two
 * different saves; the section is still validated on its own.
 */
export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;

  const row = await getLatestOrgConfigVersion(orgId);
  let llm: LlmSection | null = null;
  let error: string | null = null;
  if (row) {
    const section = readStoredOrgConfig(row).sections.llm;
    if (section instanceof OrgConfigError) error = section.message;
    else llm = section ?? null;
  }
  return NextResponse.json({
    version: row?.version ?? null,
    packOwned: row?.createdBy === PACK_ACTOR,
    llm,
    error,
    deploymentDefaults: usesDeploymentSettings(orgId),
  });
}

/**
 * Saves a new org config version whose org.yaml differs from the current one
 * only in the `llm` section (comments and everything else kept), only if the
 * current version is still the one the form loaded, and only if the whole
 * config still validates.
 */
export async function PUT(request: Request) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
  }
  const body = SaveBodySchema.safeParse(raw);
  if (!body.success) return issuesResponse(body.error);
  const form = LlmFormSchema.safeParse(body.data.llm);
  if (!form.success) return issuesResponse(form.error);
  const row = await getLatestOrgConfigVersion(orgId);
  if (!row) {
    // The first stored version is the whole org config (prompts, warehouse,
    // sign-in all switch to it); it shouldn't be one holding only the LLM.
    return NextResponse.json(
      { error: saveCompanyFirst('edit the LLM settings here') },
      { status: 409 },
    );
  }
  if (row.version !== body.data.expectedVersion) {
    return NextResponse.json({ error: STALE }, { status: 409 });
  }
  if (row.schemaVersion !== ORG_CONFIG_SCHEMA_VERSION) {
    // Its file text is in another schema's shape; editing it here would save
    // that shape under this build's schema version.
    return NextResponse.json(
      { error: `The current org config was saved under schema ${row.schemaVersion}, and this build edits schema ${ORG_CONFIG_SCHEMA_VERSION}. Save it through the org config import instead.` },
      { status: 409 },
    );
  }

  const issue = await llmSaveIssue(orgId, form.data, storedLlmSection(row), offHostKeyRefusal);
  if (issue) return NextResponse.json({ error: 'Invalid LLM settings', issues: [{ path: issue.path, message: issue.message }] }, { status: 400 });

  let orgYaml: string;
  try {
    orgYaml = setLlmInOrgYaml(row.orgYaml, form.data);
  } catch (err) {
    if (err instanceof LlmYamlEditError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  const files = { orgYaml, semanticYaml: row.semanticYaml, knowledgeMd: row.knowledgeMd };

  try {
    // Strict, as on import: the whole config must validate, not just this section.
    parseOrgConfigFiles(files);
    const saved = await saveOrgConfigIfLatest(orgId, { ...files, actor: admin.email, note: 'LLM settings' }, row.version);
    if (!saved) return NextResponse.json({ error: STALE }, { status: 409 });
    await recordAuditEventBestEffort({ orgId, actorEmail: admin.email, action: 'llm_settings.update', target: null, metadata: { version: saved.version } });
    return NextResponse.json({ version: saved.version });
  } catch (err) {
    if (err instanceof OrgConfigError) {
      return NextResponse.json({ error: 'Invalid org config', issues: err.issues }, { status: 400 });
    }
    throw err;
  }
}
