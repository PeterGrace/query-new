import type Anthropic from '@anthropic-ai/sdk';
import { db } from '@/lib/db';
import {
  workflows,
  workflowMembers,
} from '@/lib/db/schema';
import { eq, and } from 'drizzle-orm';
import { recordRunAuditEvent } from '@/lib/audit';
import { applyIsPublic, getDefaultWorkflowVisibility } from '@/lib/workflow-app/visibility';
import { getWorkflowRole } from './workflow-app';

// The same event POST /api/workflows and PATCH /api/workflows/[id] record, so a
// workflow shared through the agent shows in the audit log too. The actor is
// the admin who started the run while impersonating its user, if one did.
async function recordVisibilityChange(userId: string, actingUserId: string | undefined, orgId: string, workflowId: string, from: string | null, to: string) {
  await recordRunAuditEvent({ userId, actingUserId }, {
    orgId,
    action: 'workflow.visibility_change',
    target: workflowId,
    metadata: { from, to, via: 'agent' },
  });
}

// is_public predates visibility (applyIsPublic): say what it does now, so a
// "make it private" request isn't answered with an app still open by link.
const IS_PUBLIC_DESCRIPTION =
  "Whether the workflow is listed in everyone's Explore tab. false only unlists it: anyone with the link can still open it. Making it private is done by the owner from Share on the app page.";

export const workflowBuilderTools: Anthropic.Tool[] = [
  {
    name: 'create_workflow',
    description: 'Create a new workflow (custom agent). Saves to the database and returns a URL.',
    input_schema: {
      type: 'object' as const,
      properties: {
        name: { type: 'string', description: 'Short, descriptive name for the workflow' },
        description: { type: 'string', description: 'What this agent does' },
        system_prompt: { type: 'string', description: 'The full system prompt for the agent' },
        allowed_tools: {
          type: 'array',
          items: { type: 'string' },
          description: 'Names of tools from list_available_tools to enable',
        },
        is_public: { type: 'boolean', description: IS_PUBLIC_DESCRIPTION },
      },
      required: ['name', 'system_prompt', 'allowed_tools'],
    },
  },
  {
    name: 'update_workflow',
    description: 'Update an existing workflow.',
    input_schema: {
      type: 'object' as const,
      properties: {
        workflow_id: { type: 'string', description: 'UUID of the workflow to update' },
        name: { type: 'string' },
        description: { type: 'string' },
        system_prompt: { type: 'string' },
        allowed_tools: { type: 'array', items: { type: 'string' } },
        is_public: { type: 'boolean', description: IS_PUBLIC_DESCRIPTION },
      },
      required: ['workflow_id'],
    },
  },
  {
    name: 'list_available_tools',
    description: 'List all built-in tools available for workflows.',
    input_schema: {
      type: 'object' as const,
      properties: {},
      required: [],
    },
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// create_workflow
// ─────────────────────────────────────────────────────────────────────────────

export interface CreateWorkflowArgs {
  name: string;
  description?: string;
  system_prompt: string;
  allowed_tools: string[];
  is_public?: boolean;
}

export async function executeCreateWorkflow(
  userId: string,
  orgId: string,
  args: CreateWorkflowArgs,
  actingUserId?: string,
): Promise<{ workflow_id: string; url: string }> {
  const visibility = applyIsPublic(await getDefaultWorkflowVisibility(orgId), args.is_public);
  const [workflow] = await db
    .insert(workflows)
    .values({
      userId,
      orgId,
      name: args.name,
      description: args.description ?? null,
      systemPrompt: args.system_prompt,
      allowedTools: args.allowed_tools,
      visibility,
    })
    .returning({ id: workflows.id });

  // Add owner membership
  await db.insert(workflowMembers).values({
    workflowId: workflow.id,
    userId,
    role: 'owner',
  });

  if (visibility !== 'private') {
    await recordVisibilityChange(userId, actingUserId, orgId, workflow.id, null, visibility);
  }

  return {
    workflow_id: workflow.id,
    url: `/workflows/${workflow.id}`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// update_workflow
// ─────────────────────────────────────────────────────────────────────────────

export interface UpdateWorkflowArgs {
  workflow_id: string;
  name?: string;
  description?: string;
  system_prompt?: string;
  allowed_tools?: string[];
  is_public?: boolean;
}

export async function executeUpdateWorkflow(
  userId: string,
  orgId: string,
  args: UpdateWorkflowArgs,
  actingUserId?: string,
): Promise<{ workflow_id: string }> {
  // The same rule as PATCH /api/workflows/[id] (getWorkflowRole): membership
  // alone isn't enough, the caller's email must be in the org's domains too.
  // A workflow in another org gets no role.
  const role = await getWorkflowRole(args.workflow_id, userId, orgId);
  if (role !== 'owner' && role !== 'editor') {
    throw new Error('Not authorized to edit this workflow');
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  let visibilityFrom: string | null = null;
  if (args.name !== undefined) updates.name = args.name;
  if (args.description !== undefined) updates.description = args.description;
  if (args.system_prompt !== undefined) updates.systemPrompt = args.system_prompt;
  if (args.allowed_tools !== undefined) updates.allowedTools = args.allowed_tools;
  if (args.is_public !== undefined) {
    const [row] = await db
      .select({ visibility: workflows.visibility })
      .from(workflows)
      .where(and(eq(workflows.id, args.workflow_id), eq(workflows.orgId, orgId)));
    const visibility = row && applyIsPublic(row.visibility, args.is_public);
    // Owner-only, as in PATCH /api/workflows/[id]. An editor's agent echoing
    // the current value back is not a change and must not cost its other edits.
    if (row && visibility !== row.visibility) {
      if (role !== 'owner') throw new Error('Only the owner can change who can open this workflow');
      updates.visibility = visibility;
      visibilityFrom = row.visibility;
    }
  }

  await db
    .update(workflows)
    .set(updates)
    .where(and(eq(workflows.id, args.workflow_id), eq(workflows.orgId, orgId)));

  if (visibilityFrom !== null) {
    await recordVisibilityChange(userId, actingUserId, orgId, args.workflow_id, visibilityFrom, updates.visibility as string);
  }

  return { workflow_id: args.workflow_id };
}

// ─────────────────────────────────────────────────────────────────────────────
// list_available_tools
// ─────────────────────────────────────────────────────────────────────────────

export function executeListAvailableTools(available: Anthropic.Tool[]): {
  tools: { name: string; description: string }[];
} {
  return {
    tools: available.map((t) => ({
      name: t.name,
      description: t.description ?? '',
    })),
  };
}

