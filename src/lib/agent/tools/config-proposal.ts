import { isAdmin } from '@/lib/admin';
import { createOrgConfigProposal, ProposalRefusal } from '@/lib/org-config/proposals';
import { profileEmail, runChat } from '@/lib/org-config/proposals-store';
import type { ToolResult } from '../connectors/types';
import { PROPOSE_CONFIG_EDIT_TOOL_NAME } from '../config-proposal';

// propose_config_edit (WRITE, but never to the config): stores an edit to the
// org's knowledge.md or semantic.yaml as a pending proposal for an org admin
// to accept or reject in Settings → Admin → Config files
// (src/lib/org-config/proposals.ts). Only top-level chat runs of an admin of
// the run's org get it (run.ts), and the run's user is checked again on every
// call: losing the role mid-conversation ends it.

export const proposeConfigEditTool = {
  name: PROPOSE_CONFIG_EDIT_TOOL_NAME,
  description: `Propose an edit to the org's shared knowledge (knowledge.md) or semantic layer (semantic.yaml), for an org admin to review. It does NOT change the config: the edit is stored as pending until an admin accepts it, and every user's agent reads these files once accepted. Call it only after the user agreed in this conversation to propose it. Never put secrets, credentials or personal data in it. org.yaml can't be proposed.
knowledge.md edits (\`edit\`), made on the latest stored file:
- {"op":"append_section","heading":"ARR","text":"..."}: a new "## ARR" section at the end.
- {"op":"insert_after_heading","heading":"Metrics","text":"..."}: added at the end of the section under the one existing "Metrics" heading.
- {"op":"replace","find":"...","replace":"..."}: \`find\` must match the stored text exactly, in one place.
semantic.yaml edits (\`edit\`), made on the latest stored file: {"list":"cubes"|"metrics"|"routingRules"|"glossary"|"referenceQueries"|"retiredTables"|"productTables","fields":{...}} adds an item; with "item" (the existing item's name as your semantic layer lists it: a routing rule's "when", a glossary "term", a reference query's "question") it edits that item's fields instead; {"list":...,"item"?:...,"yaml":"..."} writes the item as YAML; {"list":...,"item":...,"delete":true} removes it. Never pass an index. Several routing rules may share a "when": then also pass "prefer" (that rule's prefer, as written) beside "item" to pick one. An item renamed or removed since you read it is refused: check its current name. metrics fields: name, description, kind (level|flow|unknown), cube, composite ({of, rule} or null); cubes: name, description, requiredFilters, inputTables, connection; routingRules: when, prefer, avoid, note, connection; glossary: term, definition; referenceQueries: question, sql, connection; retiredTables: name, replacement, connection; productTables: name, description, shortDescription. The fields object needs every key of its list ('' or [] for unset), except connection: the id of one of org.yaml's connections (a cube's: a Snowflake one), '' to unset it, left out to keep it as is.
Sections are edited whole, without "list" or "item": {"section":"compositeGuidance","fields":{"heading":"...","body":"..."}}; {"section":"dashboardSourceNotes"|"siblingTables"|"metricExamples"|"metricsDocTopics","fields":["...", ...]} (the whole list); {"section":...,"yaml":"..."}; {"section":...,"delete":true}.
The result is checked like an admin's save; a refusal says what to fix. Returns the proposal's link: tell the user it is waiting for an admin's review, never that it is saved.`,
  input_schema: {
    type: 'object' as const,
    properties: {
      file: { type: 'string', enum: ['knowledge.md', 'semantic.yaml'] },
      summary: { type: 'string', description: 'One short line for the admin: what the edit does, e.g. "Define ARR as excluding trials".' },
      rationale: { type: 'string', description: 'What the user said that prompted it, briefly and in their words where possible.' },
      edit: {
        type: 'object',
        description: 'The edit, in the shape for `file` described above.',
        properties: {
          item: { type: 'string', description: 'semantic.yaml: the existing item to change, by name (a routing rule: its `when`). Leave out to add an item.' },
          prefer: { type: 'string', description: 'semantic.yaml routing rules only: the rule\'s `prefer`, to pick one of several rules sharing the `when` in `item`.' },
        },
      },
    },
    required: ['file', 'summary', 'rationale', 'edit'],
  },
};

/** Whether the run's user is an owner or admin of the run's org (and not disabled). */
export async function isRunUserOrgAdmin(userId: string, orgId: string): Promise<boolean> {
  const email = await profileEmail(userId);
  return email !== null && (await isAdmin(email, orgId));
}

/**
 * Whether a run gets propose_config_edit: a top-level run in plain chat mode
 * (`plainChat`: not a dashboard, drill-down, workflow, builder or certification
 * run), started from the web chat, not by the eval harness, whose user is an
 * admin of the run's org. Sub-agents never get it (buildSubagentToolMap).
 */
export async function runGetsConfigProposalTool(run: {
  surface: string | null | undefined;
  plainChat: boolean;
  evalRun: boolean;
  userId: string;
  orgId: string;
}): Promise<boolean> {
  if (!run.plainChat || run.surface !== 'chat' || run.evalRun) return false;
  return isRunUserOrgAdmin(run.userId, run.orgId);
}

export interface ProposeConfigEditCtx {
  userId: string;
  orgId: string;
  runId: string;
}

export async function executeProposeConfigEdit(input: Record<string, unknown>, ctx: ProposeConfigEditCtx): Promise<ToolResult> {
  const email = await profileEmail(ctx.userId);
  // Again here, not only when the run was built: a role can change mid-run.
  if (email === null || !(await isAdmin(email, ctx.orgId))) {
    return { type: 'error', error: 'Not proposed: only an org admin can propose config edits.' };
  }
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  try {
    const chat = await runChat(ctx.orgId, ctx.runId);
    const created = await createOrgConfigProposal(
      ctx.orgId,
      { userId: ctx.userId, email, ...chat },
      { file: str(input.file), edit: input.edit, summary: str(input.summary), rationale: str(input.rationale) },
    );
    return {
      type: 'data',
      data: {
        proposed: true,
        saved: false,
        status: 'pending',
        id: created.id,
        file: created.file,
        summary: created.summary,
        link: created.link,
        note: `Pending admin review: ${created.file} is NOT changed until an org admin accepts it at ${created.link}.`,
      },
    };
  } catch (err) {
    if (err instanceof ProposalRefusal) return { type: 'error', error: `Not proposed: ${err.message}` };
    throw err;
  }
}
