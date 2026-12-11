import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { workflows } from '@/lib/db/schema';
import { AppFileConflictError, getWorkflowRole, updateAppFiles } from '@/lib/agent/tools/workflow-app';
import { publicQueryView } from '@/lib/workflow-app/queries';
import type { AppFiles, AppQueries, WorkflowAppPayload } from '@/lib/workflow-app/types';

/** The workflow's app files + saved queries, for mounting into a WebContainer. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const { id } = await params;

  const role = await getWorkflowRole(id, user.id, orgId);
  if (!role) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const [row] = await db
    .select({ appFiles: workflows.appFiles, appQueries: workflows.appQueries, updatedAt: workflows.updatedAt })
    .from(workflows)
    .where(and(eq(workflows.id, id), eq(workflows.orgId, orgId)));
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const canEdit = role === 'owner' || role === 'editor';
  const queries = (row.appQueries ?? {}) as AppQueries;
  const payload: WorkflowAppPayload = {
    files: (row.appFiles ?? {}) as AppFiles,
    queries: canEdit ? queries : publicQueryView(queries),
    canEdit,
    updatedAt: row.updatedAt?.toISOString() ?? null,
  };
  return NextResponse.json(payload);
}

/**
 * Hand edits from the workbench Code tab: `{ files: [{path, contents, base?}], delete?: [path] }`.
 * `base` is the stored contents the edit started from; a mismatch is a 409
 * with the conflicting paths (see updateAppFiles).
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const { id } = await params;

  const body = (await request.json().catch(() => null)) as {
    files?: Array<{ path: string; contents: string; base?: string | null }>;
    delete?: string[];
  } | null;
  if (!body || (!Array.isArray(body.files) && !Array.isArray(body.delete))) {
    return NextResponse.json({ error: 'Expected { files, delete }' }, { status: 400 });
  }
  if (body.files?.some((f) => f.base !== undefined && f.base !== null && typeof f.base !== 'string')) {
    return NextResponse.json({ error: 'base must be a string or null' }, { status: 400 });
  }

  try {
    const result = await updateAppFiles(id, user.id, orgId, body.files ?? [], body.delete ?? []);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof AppFileConflictError) {
      return NextResponse.json({ error: err.message, conflicts: err.paths }, { status: 409 });
    }
    const message = err instanceof Error ? err.message : 'Failed to save';
    const status = /not authorized/i.test(message) ? 403 : /not found/i.test(message) ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
