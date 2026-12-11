import { z } from 'zod';
import { isAdminRole } from '@/lib/admin';
import type { OrgConfigProposalFile, OrgConfigProposalStatus } from '@/lib/db/schema';
import { listUsers } from '@/lib/roles/manage';
import { CONFIG_FILE_KEYS, CONFIG_FILE_MAX_CHARS } from './config-files';
import { OrgConfigError, type OrgConfigIssue } from './loader';
import {
  decideProposal,
  getProposal,
  insertProposal,
  insertProposalNotifications,
  markProposalDecided,
  type OrgConfigProposalRow,
} from './proposals-store';
import { saveOrgConfigFile, withFile, type SaveOrgConfigFileResult } from './save-file';
import { ORG_CONFIG_SCHEMA_VERSION } from './schema';
import { fencedLines, parseAtxHeading } from './outline';
import { applySemanticEdit, SEMANTIC_LISTS, SemanticEditSchema, semanticItems, type RoutingRuleFields, type SemanticEdit, type SemanticList } from './semantic-form';
import { getLatestOrgConfigVersion, parseOrgConfigForSave } from './store';
import { OrgYamlEditError } from './warehouse-form';

// Server-only: edits to the org's knowledge.md or semantic.yaml the chat agent
// proposes (propose_config_edit) and an org admin accepts or rejects in
// Settings → Admin → Config files. The agent never saves the config: a
// proposal is the whole file as the edit leaves the latest stored version,
// checked as a save would check it, and stored as pending. Accepting saves it
// through saveOrgConfigFile against the version it was made on, so a file
// that changed since is a conflict for the admin, never overwritten. Never
// org.yaml: sign-in, LLM and secret settings are not the agent's to propose.

export const PROPOSAL_CREATE_ACTION = 'org_config.proposal_create';
export const PROPOSAL_ACCEPT_ACTION = 'org_config.proposal_accept';
export const PROPOSAL_REJECT_ACTION = 'org_config.proposal_reject';
/** Closed without a save because the latest version already has the change. */
export const PROPOSAL_SUPERSEDE_ACTION = 'org_config.proposal_supersede';

/** Pending proposals an org may have at once: more are refused until an admin decides some. */
export const MAX_PENDING_PROPOSALS = 20;
export const PROPOSAL_SUMMARY_MAX_CHARS = 200;
export const PROPOSAL_RATIONALE_MAX_CHARS = 1_000;
const EDIT_TEXT_MAX_CHARS = 20_000;

/** Where an admin reviews a proposal. */
export function proposalPath(id: string): string {
  return `/settings/admin/files?proposal=${encodeURIComponent(id)}`;
}

const editText = z.string().max(EDIT_TEXT_MAX_CHARS);
const heading = z.string().trim().min(1).max(200);

export const KnowledgeEditSchema = z.discriminatedUnion('op', [
  /** Replaces `find`, which must appear exactly once, with `replace` ('' deletes it). */
  z.strictObject({ op: z.literal('replace'), find: editText.min(1), replace: editText }),
  /** Adds `text` at the end of the section under the one heading reading `heading`. */
  z.strictObject({ op: z.literal('insert_after_heading'), heading, text: editText.trim().min(1) }),
  /** Adds a new `## heading` section with `text` at the end of the file. */
  z.strictObject({ op: z.literal('append_section'), heading, text: editText.trim().min(1) }),
]);
export type KnowledgeEdit = z.infer<typeof KnowledgeEditSchema>;

/**
 * Thrown for an edit that can't be proposed; the message tells the agent what
 * to change. `issues` are the validation issues, when that is why.
 */
export class ProposalRefusal extends Error {
  constructor(
    message: string,
    readonly issues: OrgConfigIssue[] = [],
  ) {
    super(message);
    this.name = 'ProposalRefusal';
  }
}

/**
 * How many places `find` starts in `text`, overlapping ones included ("aaa"
 * is in "aaaa" twice), counting no further than `limit`: only 0, 1 or "more"
 * matters, and stopping keeps a long repetitive `find` from scanning on.
 */
function occurrences(text: string, find: string, limit = 2): number {
  let n = 0;
  for (let at = text.indexOf(find); at >= 0 && n < limit; at = text.indexOf(find, at + 1)) n++;
  return n;
}

interface Heading {
  line: number;
  depth: number;
  text: string;
}

/** The file's ATX headings, outside fenced code (the outline's fence rule). */
function headings(lines: string[]): Heading[] {
  const out: Heading[] = [];
  const fenced = fencedLines(lines);
  lines.forEach((line, i) => {
    if (fenced[i]) return;
    const h = parseAtxHeading(line);
    if (h?.text) out.push({ line: i, depth: h.depth, text: h.text });
  });
  return out;
}

/** "## Metrics", "Metrics" and "metrics" all name the heading "Metrics". */
const headingKey = (text: string) => text.replace(/^#+\s*/, '').trim().toLowerCase();

/** `text` without its trailing newlines. A loop: /\n+$/ is quadratic on a long run of newlines followed by text. */
function trimTrailingNewlines(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '\n') end--;
  return text.slice(0, end);
}

/** `lines` joined, with exactly one trailing newline (none for an empty file). */
function joinLines(lines: string[]): string {
  const text = trimTrailingNewlines(lines.join('\n'));
  return text ? `${text}\n` : '';
}

/**
 * The least `knowledgeMd` with `edit` made can be: exact for a replace, a lower
 * bound for the others. Over the cap, the edit is refused before it is made.
 */
function knowledgeEditMinLength(knowledgeMd: string, edit: KnowledgeEdit): number {
  if (edit.op === 'replace') return knowledgeMd.length - edit.find.length + edit.replace.length;
  return trimTrailingNewlines(knowledgeMd).length + edit.text.trim().length;
}

/** `knowledgeMd` with `edit` made. Throws ProposalRefusal for an edit it can't make. */
export function applyKnowledgeEdit(knowledgeMd: string, edit: KnowledgeEdit): string {
  if (edit.op === 'replace') {
    const n = occurrences(knowledgeMd, edit.find);
    if (n === 0) throw new ProposalRefusal('`find` is not in knowledge.md. Copy the text to replace exactly as it is in the file, whitespace included.');
    if (n > 1) throw new ProposalRefusal(`\`find\` matches more than one place in knowledge.md (overlapping matches count). Include more of the surrounding text so it matches exactly one place.`);
    const at = knowledgeMd.indexOf(edit.find);
    return knowledgeMd.slice(0, at) + edit.replace + knowledgeMd.slice(at + edit.find.length);
  }

  const lines = trimTrailingNewlines(knowledgeMd).split('\n');
  const all = headings(lines);
  const matches = all.filter((h) => headingKey(h.text) === headingKey(edit.heading));
  const text = edit.text.trim();

  if (edit.op === 'append_section') {
    if (matches.length > 0) throw new ProposalRefusal(`knowledge.md already has a "${matches[0].text}" heading. Use insert_after_heading to add to it.`);
    const title = edit.heading.replace(/^#+\s*/, '').trim();
    const body = knowledgeMd.trim() ? [...lines, ''] : [];
    return joinLines([...body, `## ${title}`, '', text]);
  }

  if (matches.length === 0) {
    const known = all.map((h) => `"${h.text}"`).join(', ');
    throw new ProposalRefusal(`knowledge.md has no "${edit.heading}" heading.${known ? ` Its headings: ${known}.` : ' It has no headings.'} Use append_section for a new one.`);
  }
  if (matches.length > 1) throw new ProposalRefusal(`knowledge.md has ${matches.length} "${edit.heading}" headings. Use replace with text around the place to add to.`);
  const target = matches[0];
  // The section runs to the next heading at its depth or above.
  const next = all.find((h) => h.line > target.line && h.depth <= target.depth);
  let end = next ? next.line : lines.length;
  while (end > target.line + 1 && lines[end - 1].trim() === '') end--;
  let restStart = end;
  while (restStart < lines.length && lines[restStart].trim() === '') restStart++;
  const rest = lines.slice(restStart);
  return joinLines([...lines.slice(0, end), '', text, ...(rest.length > 0 ? ['', ...rest] : [])]);
}

/**
 * The agent's semantic.yaml edit as applySemanticEdit takes it. The agent names
 * an existing item (`item`: a cube's or metric's name, a routing rule's
 * `when`, as the Semantic layer page titles it) rather than giving its index:
 * it never sees indices (its prompt lists items by name), and an index read
 * from one version points at another item once the list is reordered or an
 * item removed. The name is looked up in the version the edit is made on, so
 * the edit lands on that item or is refused; an item renamed or removed since
 * is a refusal the agent can act on, never a different item.
 */
export function resolveSemanticEdit(stored: string, raw: unknown): SemanticEdit {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new ProposalRefusal('Invalid semantic.yaml edit: `edit` must be an object.');
  const { item, prefer, ...rest } = raw as Record<string, unknown>;
  if ('index' in rest) {
    throw new ProposalRefusal('Name an existing semantic.yaml item with `item` (a cube\'s or metric\'s name, a routing rule\'s `when`), not `index`; leave `item` out to add a new one.');
  }
  if ('section' in rest) {
    // A section (compositeGuidance, a list of strings) is edited whole: there is no item to name.
    if (item !== undefined || prefer !== undefined || 'list' in rest) {
      throw new ProposalRefusal('A semantic.yaml section is edited whole: give `section` without `list`, `item` or `prefer`.');
    }
    const edit = SemanticEditSchema.safeParse(rest);
    if (!edit.success) throw new ProposalRefusal(`Invalid semantic.yaml edit: ${zodMessage(edit.error)}`);
    return edit.data;
  }
  if (prefer !== undefined && (typeof prefer !== 'string' || !prefer.trim())) {
    throw new ProposalRefusal('Invalid semantic.yaml edit: `prefer` must be the routing rule\'s `prefer`, as written.');
  }
  if (prefer !== undefined && (rest.list !== 'routingRules' || item === undefined)) {
    throw new ProposalRefusal('`prefer` only picks an existing routing rule, with `item` (its `when`): leave it out otherwise.');
  }
  let index: number | null = null;
  if (item !== undefined) {
    if (typeof item !== 'string' || !item.trim()) throw new ProposalRefusal('Invalid semantic.yaml edit: `item` must be the item\'s name (a routing rule\'s `when`).');
    if (!(SEMANTIC_LISTS as readonly unknown[]).includes(rest.list)) {
      throw new ProposalRefusal(`Invalid semantic.yaml edit: \`list\` must be one of ${SEMANTIC_LISTS.join(', ')}.`);
    }
    const list = rest.list as SemanticList;
    const items = semanticItems(stored)[list];
    const named = items.filter((i) => i.title.trim() === item.trim());
    if (named.length === 0) {
      const names = items.slice(0, 30).map((i) => `"${i.title}"`).join(', ');
      throw new ProposalRefusal(
        `semantic.yaml has no ${list} item "${item}" in its latest version; it may have been renamed or removed since you read it. ${names ? `Its ${list} now: ${names}${items.length > 30 ? ', …' : ''}.` : `It has no ${list}.`}`,
      );
    }
    // Routing rules may share a `when` (consecutive ones are read as one rule
    // with several preferred sources): `prefer` tells them apart.
    const rulePrefer = (i: (typeof items)[number]) => (list === 'routingRules' ? (i.fields as RoutingRuleFields).prefer.trim() : '');
    const matches = typeof prefer === 'string' ? named.filter((i) => rulePrefer(i) === prefer.trim()) : named;
    if (matches.length !== 1) {
      if (list !== 'routingRules') {
        throw new ProposalRefusal(`semantic.yaml has ${named.length} ${list} items "${item}", so the edit can't say which; an admin has to tell them apart first.`);
      }
      const candidates = named.map((i) => `"${i.title}" → ${rulePrefer(i) || '(no prefer)'}`).join('; ');
      const why =
        typeof prefer !== 'string'
          ? `${named.length} routing rules have this \`when\`; add \`prefer\` (the rule's prefer, as written) to pick one`
          : matches.length === 0
            ? `no routing rule "${item}" has prefer ${prefer.trim()}`
            : `${matches.length} routing rules have this \`when\` and prefer, so the edit can't say which; an admin has to tell them apart first`;
      throw new ProposalRefusal(`semantic.yaml: ${why}. Candidates: ${candidates}.`);
    }
    index = matches[0].index;
  } else if ('delete' in rest) {
    throw new ProposalRefusal('Name the semantic.yaml item to delete with `item`.');
  }
  const edit = SemanticEditSchema.safeParse({ ...rest, index });
  if (!edit.success) throw new ProposalRefusal(`Invalid semantic.yaml edit: ${zodMessage(edit.error)}`);
  return edit.data;
}

export interface ProposeInput {
  /** Anything but knowledge.md and semantic.yaml is refused. */
  file: string;
  /** A KnowledgeEdit for knowledge.md, a SemanticEdit for semantic.yaml; checked here. */
  edit: unknown;
  summary: string;
  rationale: string;
}

export interface ProposeActor {
  userId: string;
  email: string;
  sessionId: string | null;
  messageId: string | null;
}

export interface ProposalCreated {
  id: string;
  file: OrgConfigProposalFile;
  baseVersion: number;
  summary: string;
  link: string;
}

function overCap(file: OrgConfigProposalFile, chars: number, atLeast: boolean): ProposalRefusal {
  const max = CONFIG_FILE_MAX_CHARS[file];
  return new ProposalRefusal(
    `${file} would be ${atLeast ? 'at least ' : ''}${chars.toLocaleString('en-US')} characters; the limit is ${max.toLocaleString('en-US')}. Propose something shorter.`,
  );
}

function zodMessage(error: z.ZodError): string {
  return error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');
}

function formatIssues(issues: OrgConfigIssue[]): string {
  return issues
    .slice(0, 5)
    .map((i) => `${i.file}${i.line ? `:${i.line}` : ''}${i.path ? ` ${i.path}` : ''}: ${i.message}`)
    .join('; ');
}

/**
 * Makes `input.edit` on the org's latest stored file, checks the result as a
 * save would (with the other two files as stored) and stores it as a pending
 * proposal. Throws ProposalRefusal, saying why, for one that can't be made.
 * The caller has checked the actor is an admin of the org.
 */
export async function createOrgConfigProposal(orgId: string, actor: ProposeActor, input: ProposeInput): Promise<ProposalCreated> {
  if (input.file === 'org.yaml') {
    throw new ProposalRefusal('org.yaml can\'t be proposed: sign-in, LLM and secret settings are changed by an admin in Settings only.');
  }
  if (input.file !== 'knowledge.md' && input.file !== 'semantic.yaml') {
    throw new ProposalRefusal('`file` must be knowledge.md or semantic.yaml.');
  }
  const file: OrgConfigProposalFile = input.file;
  const summary = input.summary.replace(/\s+/g, ' ').trim();
  if (!summary) throw new ProposalRefusal('`summary` is required: one short line saying what the edit does.');
  if (summary.length > PROPOSAL_SUMMARY_MAX_CHARS) throw new ProposalRefusal(`\`summary\` is ${summary.length} characters; keep it under ${PROPOSAL_SUMMARY_MAX_CHARS}.`);
  const rationale = input.rationale.trim().slice(0, PROPOSAL_RATIONALE_MAX_CHARS);

  const latest = await getLatestOrgConfigVersion(orgId);
  if (!latest) throw new ProposalRefusal('The org has no saved config yet, so there is nothing to edit. An admin sets it up in Settings first.');
  if (latest.schemaVersion > ORG_CONFIG_SCHEMA_VERSION) throw new ProposalRefusal('The org config was saved by a newer version of the app; it can\'t be edited from here.');
  const stored = latest[CONFIG_FILE_KEYS[file]];

  let content: string;
  try {
    if (file === 'knowledge.md') {
      const edit = KnowledgeEditSchema.safeParse(input.edit);
      if (!edit.success) throw new ProposalRefusal(`Invalid knowledge.md edit: ${zodMessage(edit.error)}`);
      const least = knowledgeEditMinLength(stored, edit.data);
      if (least > CONFIG_FILE_MAX_CHARS[file]) throw overCap(file, least, true);
      content = applyKnowledgeEdit(stored, edit.data);
    } else {
      content = applySemanticEdit(stored, resolveSemanticEdit(stored, input.edit));
    }
  } catch (err) {
    if (err instanceof OrgYamlEditError) throw new ProposalRefusal(`Can't make this semantic.yaml edit: ${err.message}`);
    throw err;
  }

  if (content === stored) throw new ProposalRefusal(`The edit leaves ${file} as it is; there is nothing to propose.`);
  if (content.length > CONFIG_FILE_MAX_CHARS[file]) throw overCap(file, content.length, false);
  try {
    parseOrgConfigForSave(orgId, withFile(latest, file, content));
  } catch (err) {
    if (err instanceof OrgConfigError) throw new ProposalRefusal(`The edited ${file} isn't a valid org config: ${formatIssues(err.issues)}`, err.issues);
    throw err;
  }

  const inserted = await insertProposal(
    orgId,
    { file, baseVersion: latest.version, proposedContent: content, summary, rationale, createdByUserId: actor.userId, sessionId: actor.sessionId, messageId: actor.messageId },
    { actorEmail: actor.email, action: PROPOSAL_CREATE_ACTION, metadata: { baseVersion: latest.version, chars: content.length, sessionId: actor.sessionId } },
    MAX_PENDING_PROPOSALS,
  );
  if (inserted.kind === 'cap') {
    throw new ProposalRefusal(`The org already has ${inserted.pending} proposals waiting for an admin (the most at once is ${MAX_PENDING_PROPOSALS}). Ask an admin to review them in Settings first.`);
  }
  if (inserted.kind === 'duplicate') {
    throw new ProposalRefusal(`The same edit is already waiting for an admin's review: ${proposalPath(inserted.id)}`);
  }

  await notifyAdmins(orgId, actor, file, summary, inserted.id);
  return { id: inserted.id, file, baseVersion: latest.version, summary, link: proposalPath(inserted.id) };
}

/** Tells the org's other admins in the app; best effort: the proposal stands without it. */
async function notifyAdmins(orgId: string, actor: ProposeActor, file: string, summary: string, id: string): Promise<void> {
  try {
    const admins = (await listUsers(orgId)).filter((u) => isAdminRole(u.role) && !u.disabledAt && u.id !== actor.userId);
    await insertProposalNotifications(orgId, admins.map((u) => u.id), `Proposed edit to ${file}`, `${actor.email}'s chat proposed: ${summary}`, proposalPath(id));
  } catch (err) {
    console.error('[org-config] Could not notify admins of a config proposal:', err);
  }
}

/** Thrown inside the save's transaction when the proposal was decided meanwhile: rolls the save back. */
class NoLongerPending extends Error {}

export type AcceptProposalResult =
  | { kind: 'accepted'; version: number; rebasedFrom: number | null }
  | { kind: 'not-found' }
  | { kind: 'not-pending'; status: OrgConfigProposalStatus }
  /** The file is already the proposal's in the latest version; the proposal is marked superseded. */
  | { kind: 'already-applied'; version: number }
  | (Extract<SaveOrgConfigFileResult, { kind: 'conflict' }> & { file: OrgConfigProposalFile })
  | Exclude<SaveOrgConfigFileResult, { kind: 'saved' } | { kind: 'unchanged' } | { kind: 'conflict' }>;

/**
 * Saves the proposal's file as the next version against `expectedVersion`
 * (default: the version it was made on), marking it accepted in the save's
 * transaction with its audit row. A file changed since is a conflict and
 * nothing is saved; `expectedVersion` set to the conflicting version, after the
 * admin reviewed the proposal against it, saves over it.
 */
export async function acceptOrgConfigProposal(orgId: string, id: string, actorEmail: string, expectedVersion?: number): Promise<AcceptProposalResult> {
  const proposal = await getProposal(orgId, id);
  if (!proposal) return { kind: 'not-found' };
  if (proposal.status !== 'pending') return { kind: 'not-pending', status: proposal.status };

  let result: SaveOrgConfigFileResult;
  try {
    result = await saveOrgConfigFile(orgId, {
      file: proposal.file,
      content: proposal.proposedContent,
      expectedVersion: expectedVersion ?? proposal.baseVersion,
      actor: actorEmail,
      note: `Accepted the agent's proposal: ${proposal.summary}`.slice(0, 1000),
      audit: { action: PROPOSAL_ACCEPT_ACTION, metadata: { proposalId: proposal.id, baseVersion: proposal.baseVersion } },
      inTransaction: async (tx) => {
        if (!(await markProposalDecided(tx, orgId, proposal.id, 'accepted', actorEmail))) throw new NoLongerPending();
      },
    });
  } catch (err) {
    if (err instanceof NoLongerPending) return stillPending(orgId, proposal);
    throw err;
  }

  switch (result.kind) {
    case 'saved':
      return { kind: 'accepted', version: result.saved.version, rebasedFrom: result.rebasedFrom };
    case 'unchanged': {
      const marked = await decideProposal(orgId, proposal.id, 'superseded', {
        actorEmail,
        action: PROPOSAL_SUPERSEDE_ACTION,
        target: proposal.file,
        metadata: { proposalId: proposal.id, reason: 'already-applied', version: result.version },
      });
      return marked ? { kind: 'already-applied', version: result.version } : stillPending(orgId, proposal);
    }
    case 'conflict': {
      // Another admin's accept of this same proposal is a conflict too: say it was decided.
      const now = await getProposal(orgId, proposal.id);
      if (now && now.status !== 'pending') return { kind: 'not-pending', status: now.status };
      return { ...result, file: proposal.file };
    }
    default:
      return result;
  }
}

/** After a decision that found the proposal no longer pending: what it is now. */
async function stillPending(orgId: string, proposal: OrgConfigProposalRow): Promise<{ kind: 'not-pending'; status: OrgConfigProposalStatus } | { kind: 'not-found' }> {
  const now = await getProposal(orgId, proposal.id);
  return now ? { kind: 'not-pending', status: now.status } : { kind: 'not-found' };
}

export type RejectProposalResult = { kind: 'rejected'; status: 'rejected' | 'superseded' } | { kind: 'not-found' } | { kind: 'not-pending'; status: OrgConfigProposalStatus };

/** Rejects a pending proposal (or marks it superseded: overtaken by another change), with its audit row. */
export async function rejectOrgConfigProposal(
  orgId: string,
  id: string,
  actorEmail: string,
  options: { note?: string | null; superseded?: boolean } = {},
): Promise<RejectProposalResult> {
  const proposal = await getProposal(orgId, id);
  if (!proposal) return { kind: 'not-found' };
  if (proposal.status !== 'pending') return { kind: 'not-pending', status: proposal.status };
  const status = options.superseded ? 'superseded' : 'rejected';
  const decided = await decideProposal(orgId, id, status, {
    actorEmail,
    action: PROPOSAL_REJECT_ACTION,
    target: proposal.file,
    metadata: { proposalId: id, superseded: Boolean(options.superseded), note: options.note || null },
  });
  return decided ? { kind: 'rejected', status } : stillPending(orgId, proposal);
}
