import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { getLatestOrgConfigVersion } from '@/lib/org-config/store';
import { startOrgConfigDraft } from '@/lib/onboarding/run';
import { listDrafts } from '@/lib/onboarding/store';
import { isWarehouseConfigured } from '@/lib/warehouse/adapters/snowflake/resolve';

// Onboarding drafts: an org config drafted from warehouse metadata for an
// admin to review, or (kind refresh) only what the stored one lacks.
// Admin-only (requireAdmin). Starting one never touches the live config.

const StartBodySchema = z.strictObject({ kind: z.enum(['onboarding', 'refresh']).default('onboarding') });

/** The latest drafts, newest first, without their files. */
export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;
  return NextResponse.json({ drafts: await listDrafts(orgId) });
}

/**
 * Starts a draft and returns its id at once (202); poll GET
 * /api/admin/onboarding/drafts/[id]. One at a time. Body (optional):
 * { kind: 'onboarding' | 'refresh' }.
 */
export async function POST(request: Request) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;

  let raw: unknown = {};
  try {
    const text = await request.text();
    if (text.trim()) raw = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
  }
  const body = StartBodySchema.safeParse(raw);
  if (!body.success) {
    return NextResponse.json(
      { error: 'Invalid request body', issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      { status: 400 },
    );
  }
  const { kind } = body.data;

  if (!(await isWarehouseConfigured(orgId))) {
    return NextResponse.json({ error: 'No warehouse is configured. Set one up in Settings → Databases first.' }, { status: 409 });
  }
  if (kind === 'refresh' && !(await getLatestOrgConfigVersion(orgId))) {
    return NextResponse.json({ error: 'Nothing is saved yet to refresh. Draft the first org config instead.' }, { status: 409 });
  }
  const result = await startOrgConfigDraft({ email: admin.email, profileId: admin.profileId, orgId }, kind);
  if (!result.started) {
    return NextResponse.json({ error: 'A draft is already running.', id: result.runningId }, { status: 409 });
  }
  return NextResponse.json({ id: result.id }, { status: 202 });
}
