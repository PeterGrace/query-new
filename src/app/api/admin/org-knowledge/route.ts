import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { PACK_ACTOR } from '@/lib/org-config/bootstrap';
import { saveCompanyFirst } from '@/lib/org-config/first-version';
import { saveOrgConfigFile } from '@/lib/org-config/save-file';
import { KNOWLEDGE_MAX_CHARS } from '@/lib/org-config/schema';
import { getLatestOrgConfigVersion, getOrgConfigVersion } from '@/lib/org-config/store';

// Read (GET) and edit (PUT) the org config's knowledge.md, which the chat and
// dashboard prompts carry as "Organization knowledge". Admin-only, checked on
// the real session email (impersonation doesn't apply here): the text goes
// into every agent prompt, so editing it is a prompt-injection surface.
//
// No page calls it since Settings → Admin → Config files replaced the
// knowledge editor; it stays for API users (docs/SELF_HOST.md). A save is
// PUT /api/admin/org-config/files/knowledge.md's (src/lib/org-config/save-file.ts):
// audited, saved over versions that left knowledge.md alone, a 409 when one changed it.

// The body's own bound; the real limit (KNOWLEDGE_MAX_CHARS) is checked with
// the rest of the config, so it reports like any other config issue.
const MAX_BODY_CHARS = 1_000_000;

const SaveBodySchema = z.strictObject({
  knowledgeMd: z.string().max(MAX_BODY_CHARS),
  /** The version the text was edited on. */
  version: z.number().int().positive(),
});

export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;

  const row = await getLatestOrgConfigVersion(orgId);
  return NextResponse.json({
    version: row?.version ?? null,
    knowledgeMd: row?.knowledgeMd ?? '',
    maxChars: KNOWLEDGE_MAX_CHARS,
    // Saving here makes the latest version an admin's, which stops the
    // deployment's pack from updating the config on later deploys.
    packManaged: row?.createdBy === PACK_ACTOR,
  });
}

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
  if (!body.success) {
    return NextResponse.json(
      { error: 'Invalid request body', issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      { status: 400 },
    );
  }

  const result = await saveOrgConfigFile(orgId, {
    file: 'knowledge.md',
    content: body.data.knowledgeMd,
    expectedVersion: body.data.version,
    actor: admin.email,
    note: 'Edited organization knowledge in Settings',
  });

  switch (result.kind) {
    case 'saved':
      return NextResponse.json({
        version: result.saved.version,
        createdAt: result.saved.createdAt,
        createdBy: result.saved.createdBy,
        rebasedFrom: result.rebasedFrom,
      });
    case 'unchanged': {
      // Already the latest text: nothing is saved, and the latest version is what it would have been.
      const latest = await getOrgConfigVersion(orgId, result.version);
      return NextResponse.json({ version: result.version, createdAt: latest?.createdAt ?? null, createdBy: latest?.createdBy ?? null, unchanged: true });
    }
    case 'no-config':
      return NextResponse.json({ error: saveCompanyFirst('edit its knowledge here') }, { status: 409 });
    case 'newer-schema':
      return NextResponse.json(
        { error: `Org config version ${result.version} was saved by a newer version of the app. Edit it there.`, version: result.version },
        { status: 409 },
      );
    case 'conflict':
      return NextResponse.json(
        {
          error: `Someone changed knowledge.md since version ${body.data.version} (it is now version ${result.latest.version}). Your text was not saved: copy it, reload, and apply it again.`,
          reason: 'conflict',
          version: result.latest.version,
        },
        { status: 409 },
      );
    case 'invalid':
      return NextResponse.json({ error: 'Invalid org config', issues: result.issues }, { status: 400 });
    case 'busy':
      return NextResponse.json(
        { error: 'Other saves kept landing while this one was checked. Try again.', reason: 'busy', version: result.version },
        { status: 409 },
      );
    case 'refused':
      // knowledge.md has no checks beyond validation.
      throw new Error('knowledge.md save refused without a check');
  }
}
