import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { CONFIG_FILE_NAMES, CONFIG_FILE_REQUEST_MAX_CHARS } from '@/lib/org-config/config-files';
import { orgConfigFileIssues } from '@/lib/org-config/save-file';

// POST /api/admin/org-config/validate: the issues saving one edited file over
// the latest version would raise (strict validation with the stored
// others), each with its file, path and line. Saves nothing. The Config files
// editor calls it as the admin types. Admin-only, checked on the real session email.

const ValidateBodySchema = z
  .strictObject({ file: z.enum(CONFIG_FILE_NAMES), content: z.string() })
  .refine(({ file, content }) => content.length <= CONFIG_FILE_REQUEST_MAX_CHARS[file], {
    error: 'Too long to check',
    path: ['content'],
  });

export async function POST(request: Request) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
  }
  const body = ValidateBodySchema.safeParse(raw);
  if (!body.success) {
    return NextResponse.json(
      { error: 'Invalid request body', issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      { status: 400 },
    );
  }

  const result = await orgConfigFileIssues(orgId, body.data.file, body.data.content);
  if (!result) return NextResponse.json({ error: 'No org config is saved yet.', reason: 'no-config' }, { status: 409 });
  return NextResponse.json(result);
}
