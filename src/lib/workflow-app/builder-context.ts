import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { workflows } from '@/lib/db/schema';
import { canonicalToolName } from '@/lib/agent/tool-names';
import type { AppFiles, AppQueries } from './types';

/**
 * System-prompt suffix for a builder run whose workbench has a workflow open.
 * Lists paths and query names only — the builder calls `read_app_files` for
 * contents, so a large app doesn't bloat every turn.
 */
export async function buildBuilderWorkflowContext(workflowId: string, orgId: string): Promise<string> {
  const [wf] = await db
    .select({
      name: workflows.name,
      description: workflows.description,
      allowedTools: workflows.allowedTools,
      appFiles: workflows.appFiles,
      appQueries: workflows.appQueries,
    })
    .from(workflows)
    .where(and(eq(workflows.id, workflowId), eq(workflows.orgId, orgId)));
  if (!wf) return '';

  const paths = Object.keys((wf.appFiles ?? {}) as AppFiles).sort();
  const queries = Object.entries((wf.appQueries ?? {}) as AppQueries);

  return [
    '## Currently open workflow',
    `The user has this workflow open in the workbench. Edit it — do not create a new workflow unless they ask for one.`,
    `- workflow_id: ${workflowId}`,
    `- name: ${wf.name}${wf.description ? ` — ${wf.description}` : ''}`,
    `- agent tools: ${wf.allowedTools.map(canonicalToolName).join(', ') || '(none)'}`,
    `- app files (${paths.length}): ${paths.join(', ') || '(no app yet — scaffold one)'}`,
    `- saved queries (${queries.length}): ${queries.map(([n, q]) => `${n}(${Object.keys(q.params ?? {}).join(', ')}) → [${(q.columns ?? []).join(', ')}]`).join('; ') || '(none)'}`,
    'Call `read_app_files` before changing existing files: the user may have edited them by hand.',
  ].join('\n');
}
