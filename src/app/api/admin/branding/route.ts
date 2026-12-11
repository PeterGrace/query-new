import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAuditEventBestEffort } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { PACK_ACTOR } from '@/lib/org-config/bootstrap';
import { BRAND_ASSET_KINDS } from '@/lib/org-config/brand-asset-ref';
import { getLatestBrandAssetInfo, type BrandAssetInfo } from '@/lib/org-config/brand-assets-store';
import { BrandingFormSchema, brandingFormFromSection, BrandingYamlEditError, setBrandingInOrgYaml, type BrandingForm } from '@/lib/org-config/branding-form';
import { saveCompanyFirst } from '@/lib/org-config/first-version';
import { OrgConfigError, parseOrgConfigFiles, readStoredOrgConfig } from '@/lib/org-config/loader';
import { missingBrandAssetRefusal } from '@/lib/org-config/org-yaml-checks';
import { ORG_CONFIG_SCHEMA_VERSION } from '@/lib/org-config/schema';
import { getLatestOrgConfigVersion, saveOrgConfigIfLatest } from '@/lib/org-config/store';

// Settings → Admin → Branding: read and save branding.productName, logoUrl,
// faviconUrl and theme alone. Admin-only, checked on the real session email
// (impersonation doesn't apply). The images themselves are uploaded with
// POST /api/admin/brand-assets/[kind]; the config only names them
// ("asset:logo"). A save reaches every page on its next load: it NOTIFYs
// every process, which drops the cached org config getBranding() reads.

const SaveBodySchema = z.strictObject({
  /** The version the form was loaded from; the save is refused if anyone saved since. */
  expectedVersion: z.number().int().positive(),
  branding: z.unknown(),
});

const STALE = 'The org config was saved by someone else since you opened this page. Reload to see their changes.';

function issuesResponse(error: z.ZodError) {
  return NextResponse.json(
    { error: 'Invalid branding settings', issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
    { status: 400 },
  );
}

function assetsResponse(assets: Partial<Record<string, BrandAssetInfo>>) {
  return Object.fromEntries(
    BRAND_ASSET_KINDS.map((kind) => {
      const a = assets[kind];
      return [kind, a ? { contentType: a.contentType, sha256: a.sha256, byteSize: a.byteSize, createdAt: a.createdAt, createdBy: a.createdBy } : null];
    }),
  );
}

/**
 * The stored branding as the form edits it, the company name (edited in
 * Company & sign-in, shown in the preview), the version they came from (sent
 * back on save), whether that version is the deployment's pack (saving makes
 * it admin-owned) and the latest uploaded images. Read from the latest row
 * itself rather than the cached config, so the fields and the version can't
 * come from two different saves; each section is still validated on its own.
 */
export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;

  const [row, assets] = await Promise.all([getLatestOrgConfigVersion(orgId), getLatestBrandAssetInfo(orgId)]);
  let branding: BrandingForm | null = null;
  let companyName: string | null = null;
  let error: string | null = null;
  if (row) {
    const { org, branding: section } = readStoredOrgConfig(row).sections;
    if (!(org instanceof OrgConfigError)) companyName = org.displayName ?? null;
    if (section instanceof OrgConfigError) error = section.message;
    else branding = brandingFormFromSection(section);
  }
  return NextResponse.json({
    version: row?.version ?? null,
    packOwned: row?.createdBy === PACK_ACTOR,
    branding,
    companyName,
    error,
    assets: assetsResponse(assets),
  });
}

/**
 * Saves a new org config version whose org.yaml differs from the current one
 * only in the branding fields the form changed (comments and everything else
 * kept), only if the current version is still the one the form loaded, and
 * only if every uploaded image it names exists.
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
  const form = BrandingFormSchema.safeParse(body.data.branding);
  if (!form.success) return issuesResponse(form.error);

  const [row, missingAsset] = await Promise.all([getLatestOrgConfigVersion(orgId), missingBrandAssetRefusal(orgId, form.data)]);
  // The import and Config files make the same check (org-yaml-checks.ts).
  if (missingAsset) return NextResponse.json({ error: missingAsset }, { status: 400 });

  if (!row) {
    // The first stored version is the whole org config (prompts, warehouse,
    // LLM all switch to it); it shouldn't be one holding only branding.
    return NextResponse.json(
      { error: saveCompanyFirst('edit branding here') },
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
  const stored = readStoredOrgConfig(row).sections.branding;
  if (stored instanceof OrgConfigError) {
    return NextResponse.json({ error: 'The stored branding settings don\'t validate; fix them through the org config import first.' }, { status: 409 });
  }

  let orgYaml: string;
  try {
    orgYaml = setBrandingInOrgYaml(row.orgYaml, form.data, brandingFormFromSection(stored));
  } catch (err) {
    if (err instanceof BrandingYamlEditError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  const files = { orgYaml, semanticYaml: row.semanticYaml, knowledgeMd: row.knowledgeMd };

  try {
    // Strict, as on import: the whole config must validate, not just these fields.
    parseOrgConfigFiles(files);
    const saved = await saveOrgConfigIfLatest(orgId, { ...files, actor: admin.email, note: 'branding settings' }, row.version);
    if (!saved) return NextResponse.json({ error: STALE }, { status: 409 });
    await recordAuditEventBestEffort({ orgId, actorEmail: admin.email, action: 'branding.update', target: null, metadata: { version: saved.version } });
    return NextResponse.json({ version: saved.version });
  } catch (err) {
    if (err instanceof OrgConfigError) {
      return NextResponse.json({ error: 'Invalid org config', issues: err.issues }, { status: 400 });
    }
    throw err;
  }
}
