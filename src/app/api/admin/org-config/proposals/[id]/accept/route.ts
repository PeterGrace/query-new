import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { CONFIG_FILE_KEYS } from '@/lib/org-config/config-files';
import { acceptOrgConfigProposal } from '@/lib/org-config/proposals';
import { saveCompanyFirst } from '@/lib/org-config/first-version';

// POST /api/admin/org-config/proposals/{id}/accept: saves the proposed file as
// the next org config version, through the same conflict-safe save as editing
// it in Config files, against the version it was made on. When the file
// changed since, nothing is saved: 409 with both texts, for the admin to mark
// it superseded or, having reviewed it against the latest, accept it over that
// version (`expectedVersion`). Only a pending proposal; of two decisions racing,
// one lands.

const BodySchema = z.strictObject({
  /** Accept over this version, after a conflict the admin reviewed. */
  expectedVersion: z.number().int().positive().optional(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: 'Proposal not found' }, { status: 404 });

  let raw: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      raw = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
    }
  }
  const body = BodySchema.safeParse(raw);
  if (!body.success) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  // An expectedVersion from the admin skips the conflict with the base by
  // design: it is "Accept over version N", sent only after the conflict view
  // showed what the proposal does to version N. That is the same choice as
  // "Keep mine" when editing a file here, made by an admin, never the agent.
  // The save is still checked against N: a later save that changed the file
  // is a new conflict, never overwritten unseen.

  const result = await acceptOrgConfigProposal(admin.orgId, id, admin.email, body.data.expectedVersion);
  switch (result.kind) {
    case 'accepted':
      return NextResponse.json({ status: 'accepted', version: result.version, rebasedFrom: result.rebasedFrom });
    case 'not-found':
      return NextResponse.json({ error: 'Proposal not found' }, { status: 404 });
    case 'not-pending':
      return NextResponse.json({ error: `This proposal was already ${result.status}.`, reason: 'not-pending', status: result.status }, { status: 409 });
    case 'already-applied':
      return NextResponse.json(
        { error: `Version ${result.version} already has this change, so nothing was saved; the proposal is marked superseded.`, reason: 'already-applied', version: result.version },
        { status: 409 },
      );
    case 'conflict': {
      const { file } = result;
      return NextResponse.json(
        {
          error: `${file} was changed in version ${result.latest.version} since this proposal was made. It was not saved.`,
          reason: 'conflict',
          version: result.latest.version,
          createdBy: result.latest.createdBy,
          createdAt: result.latest.createdAt,
          theirs: result.latest[CONFIG_FILE_KEYS[file]],
          base: result.base,
        },
        { status: 409 },
      );
    }
    case 'no-config':
      return NextResponse.json({ error: saveCompanyFirst('accept proposals'), reason: 'no-config' }, { status: 409 });
    case 'newer-schema':
      return NextResponse.json(
        { error: `Org config version ${result.version} was saved by a newer version of the app. Decide it there.`, reason: 'newer-schema', version: result.version },
        { status: 409 },
      );
    case 'invalid':
      return NextResponse.json({ error: 'With the latest version\'s other files, the proposed file is not a valid org config', issues: result.issues }, { status: 400 });
    case 'refused':
      return NextResponse.json(result.refusal, { status: 400 });
    case 'busy':
      return NextResponse.json({ error: 'Other saves kept landing while this one was checked. Try again.', reason: 'busy', version: result.version }, { status: 409 });
  }
}
