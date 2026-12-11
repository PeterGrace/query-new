import { and, eq, gte, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { EXPORT_ROW_CAP } from '@/lib/admin-log-export';
import { db } from '@/lib/db';
import { runCrossOrg, runWithOrg } from '@/lib/db/org-context';
import { auditEvents, organizations, profiles, SINGLE_ORG_ID } from '@/lib/db/schema';
import { reapplyAccountDeletion } from '@/lib/roles/account-deletion';
import { AccessChangeError } from '@/lib/roles/manage';
import { ACCESS_ACTIONS, validateAccessEvent, reapplyAccess } from './reapply-access';
import { ORG_DELETION_RETENTION_DAYS, purgeAfter, purgeOrgNow, reapplyOrgDeletion, reapplyOrgRestore } from './deletion';

// Re-applying deletions and access changes after a backup restore (docs/DATA_DELETION.md).
// A restore undoes every org and account deletion made after its point. The
// deployment org's audit log, exported before the restore, still has them:
// org.delete / org.restore / org.purge with the org id as target, and
// user.delete_account with the pseudonym `deleted-user:<profile id>`, the
// account's stable id, as target. The whole history is read, oldest first,
// so each org ends as its last event left it, whatever the restore point.

const DAY_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PSEUDONYM = /^deleted-user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export const REAPPLIED_ACTIONS = ['org.delete', 'org.restore', 'org.purge', 'user.delete_account', ...ACCESS_ACTIONS] as const;

export interface ExportedEvent {
  orgId?: string;
  createdAt: Date;
  actorEmail: string | null;
  action: string;
  target: string | null;
  metadata: Record<string, unknown> | null;
}

/** RFC 4180 rows, as src/lib/admin-log-export.ts writes them: quoted cells may hold commas, quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (quoted) throw new Error('CSV ends inside a quoted cell: the file is cut short');
  if (cell !== '' || row.length > 0) rows.push([...row, cell]);
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

/** csvCell's guard against spreadsheet formulas, undone: a `'` it put before `=`, `+`, `-`, `@`, tab or CR. */
const unguard = (cell: string) => (/^'[=+\-@\t\r]/.test(cell) ? cell.slice(1) : cell);

const Row = z.object({
  org_id: z.string().regex(UUID).optional(),
  created_at: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'not a timestamp'),
  actor_email: z.string().nullish(),
  action: z.string(),
  target: z.string().nullish(),
  metadata: z.record(z.string(), z.unknown()).nullish(),
});

function toEvent(row: z.infer<typeof Row>): ExportedEvent {
  return {
    ...(row.org_id ? { orgId: row.org_id.toLowerCase() } : {}),
    createdAt: new Date(row.created_at),
    actorEmail: row.actor_email || null,
    action: row.action,
    target: row.target || null,
    metadata: row.metadata ?? null,
  };
}

/**
 * The deletion and access events of one audit-log export: the CSV of Settings → Admin →
 * Audit log → Export (created_at, actor_email, action, target, metadata), or
 * JSON lines with those keys. Other actions are dropped. Throws naming the
 * line of a row it can't read: a partly read export would re-apply too little.
 */
export function parseAuditExport(text: string, orgId?: string): ExportedEvent[] {
  if (orgId && !UUID.test(orgId)) throw new Error('Invalid export org id');
  const bindOrg = (e: ExportedEvent): ExportedEvent => {
    if (orgId && e.orgId && e.orgId !== orgId.toLowerCase()) throw new Error('Export org id does not match row org_id');
    return orgId ? { ...e, orgId: orgId.toLowerCase() } : e;
  };
  const body = text.replace(/^\uFEFF/, '');
  const wanted = (e: ExportedEvent) => (REAPPLIED_ACTIONS as readonly string[]).includes(e.action);
  if (body.trimStart().startsWith('{')) {
    return body
      .split(/\r?\n/)
      .flatMap((line, i) => {
        if (!line.trim()) return [];
        let json: unknown;
        try {
          json = JSON.parse(line);
        } catch {
          throw new Error(`Line ${i + 1}: not JSON`);
        }
        const row = Row.safeParse(json);
        if (!row.success) throw new Error(`Line ${i + 1}: ${z.prettifyError(row.error)}`);
        return [toEvent(row.data)];
      })
      .filter(wanted)
      .map(bindOrg);
  }
  const [header, ...rows] = parseCsv(body);
  const columns = (header ?? []).map((h) => h.trim());
  for (const name of ['created_at', 'action', 'target', 'metadata']) {
    if (!columns.includes(name)) throw new Error(`Not an audit-log export: no ${name} column`);
  }
  // The export keeps the newest EXPORT_ROW_CAP rows and says nothing in the file: the oldest may be missing.
  if (rows.length >= EXPORT_ROW_CAP) throw new Error(`${rows.length} rows: the export may have been cut at its cap; export each action, or a date range, separately`);
  return rows
    .map((cells, i) => {
      const raw = Object.fromEntries(columns.map((name, j) => [name, unguard(cells[j] ?? '')]));
      let metadata: unknown = null;
      try {
        metadata = raw.metadata ? JSON.parse(raw.metadata) : null;
      } catch {
        throw new Error(`Row ${i + 2}: metadata is not JSON`);
      }
      const row = Row.safeParse({ ...raw, metadata });
      if (!row.success) throw new Error(`Row ${i + 2}: ${z.prettifyError(row.error)}`);
      return toEvent(row.data);
    })
    .filter(wanted)
      .map(bindOrg);
}

export type ReapplyStep =
  | { kind: 'access'; event: ExportedEvent }
  | { kind: 'org.delete'; orgId: string; deletedAt: Date }
  | { kind: 'org.purge'; orgId: string; deletedAt: Date }
  | { kind: 'org.restore'; orgId: string; restoredAt: Date }
  | { kind: 'account.delete'; profileId: string };

export interface ReapplyPlan {
  steps: ReapplyStep[];
  /** Events, or orgs, the plan leaves alone, and why. */
  skipped: string[];
}

const dateIn = (metadata: Record<string, unknown> | null, key: string): Date | null => {
  const value = metadata?.[key];
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

/**
 * What the events add up to, oldest first: each org as its last event left it
 * (deleted, purged, or restored: a deletion from before the restore point may
 * still be in the database), then each deleted account.
 * Orgs first, so an account's deletion isn't refused for being the only owner
 * of an org whose deletion is being re-applied.
 */
export function planReapply(events: ExportedEvent[]): ReapplyPlan {
  const skipped: string[] = [];
  const orgs = new Map<string, { kind: 'delete' | 'purge' | 'restore'; deletedAt: Date | null; at: Date }>();
  const accounts = new Set<string>();
  const access: ReapplyStep[] = [];
  for (const e of [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const at = e.createdAt.toISOString();
    if ((ACCESS_ACTIONS as readonly string[]).includes(e.action)) {
      validateAccessEvent(e);
      access.push({ kind: 'access', event: e });
      continue;
    }
    if (e.action === 'user.delete_account') {
      const id = (e.target && PSEUDONYM.exec(e.target)?.[1]) || (e.actorEmail && PSEUDONYM.exec(e.actorEmail)?.[1]);
      if (id) accounts.add(id.toLowerCase());
      else skipped.push(`user.delete_account at ${at}: no deleted-user:<profile id> to identify the account`);
      continue;
    }
    // Only the deployment log names org lifecycle targets by id; tenant logs use slugs.
    if (e.orgId && e.orgId !== SINGLE_ORG_ID) continue;
    if (!e.target || !UUID.test(e.target)) {
      skipped.push(`${e.action} at ${at}: target ${JSON.stringify(e.target)} is not an org id (export the deployment org's audit log)`);
      continue;
    }
    const orgId = e.target.toLowerCase();
    if (orgId === SINGLE_ORG_ID) continue;
    const prev = orgs.get(orgId);
    if (prev?.kind === 'purge') continue;
    if (e.action === 'org.delete') {
      // purgeAfter is the deletion time plus the window, to the millisecond; created_at is the transaction's start.
      const purgeAt = dateIn(e.metadata, 'purgeAfter');
      orgs.set(orgId, { kind: 'delete', deletedAt: purgeAt ? new Date(purgeAt.getTime() - ORG_DELETION_RETENTION_DAYS * DAY_MS) : e.createdAt, at: e.createdAt });
    } else if (e.action === 'org.purge') {
      orgs.set(orgId, { kind: 'purge', deletedAt: dateIn(e.metadata, 'deletedAt') ?? prev?.deletedAt ?? null, at: e.createdAt });
    } else {
      orgs.set(orgId, { kind: 'restore', deletedAt: null, at: e.createdAt });
    }
  }

  const steps: ReapplyStep[] = [];
  for (const [orgId, last] of orgs) {
    if (last.kind === 'restore') steps.push({ kind: 'org.restore', orgId, restoredAt: last.at });
    else if (!last.deletedAt) skipped.push(`org ${orgId}: purged at ${last.at.toISOString()}, but no deletion time in the export`);
    else steps.push({ kind: last.kind === 'purge' ? 'org.purge' : 'org.delete', orgId, deletedAt: last.deletedAt });
  }
  steps.push(...access);
  for (const profileId of accounts) steps.push({ kind: 'account.delete', profileId });
  return { steps, skipped };
}

export interface PurgeAfterExport {
  orgId: string;
  at: Date;
  /** False when the export has the org restored, or within its window then: the purge destroyed what the tool would have kept. */
  expected: boolean;
}

/**
 * The org.purge events this database has from after the export's last event:
 * made after the export was taken, most likely by this database's own hourly
 * purge running before the tool (ORG_DELETION_PURGE wasn't paused), or by the
 * tool itself on an earlier --apply.
 */
export async function purgesAfterExport(events: ExportedEvent[], plan: ReapplyPlan): Promise<PurgeAfterExport[]> {
  if (events.length === 0) return [];
  // The export's timestamps may be cut to milliseconds; the database's have microseconds.
  // A reduce, not Math.max(...): spreading every event as an argument overflows the stack past ~150k.
  const after = new Date(events.reduce((max, e) => Math.max(max, e.createdAt.getTime()), -Infinity) + 1);
  const rows = await runWithOrg(SINGLE_ORG_ID, () =>
    db
      .select({ target: auditEvents.target, createdAt: auditEvents.createdAt })
      .from(auditEvents)
      .where(and(eq(auditEvents.orgId, SINGLE_ORG_ID), eq(auditEvents.action, 'org.purge'), gte(auditEvents.createdAt, after)))
      .orderBy(auditEvents.createdAt),
  );
  const steps = new Map(plan.steps.flatMap((s) => (s.kind === 'account.delete' || s.kind === 'access' ? [] : [[s.orgId, s] as const])));
  return rows.flatMap(({ target, createdAt }) => {
    if (!target) return [];
    const step = steps.get(target.toLowerCase());
    const expected = step?.kind === 'org.purge' || (step?.kind === 'org.delete' && purgeAfter(step.deletedAt) <= createdAt);
    return [{ orgId: target, at: createdAt, expected }];
  });
}

export interface ReapplyOutcome {
  step: ReapplyStep;
  /** What was done, or would be in a dry run. */
  result: string;
  failed?: true;
}

/**
 * Runs the plan against the database, or with `apply` false only says what
 * it would do. Idempotent: what the database already shows is left alone, so
 * a rerun, or one cut short, finishes the rest. One step failing doesn't stop
 * the others. A deletion past its window is purged now, as the hourly pass
 * would (its data key destroyed first).
 */
export async function reapplyDeletions(plan: ReapplyPlan, opts: { apply: boolean; now?: Date }): Promise<ReapplyOutcome[]> {
  const now = opts.now ?? new Date();
  const orgIds = plan.steps.flatMap((s) => (s.kind === 'account.delete' || s.kind === 'access' ? [] : [s.orgId]));
  const profileIds = plan.steps.flatMap((s) => (s.kind === 'account.delete' ? [s.profileId] : []));
  const [orgRows, profileRows] = await runCrossOrg('deletion re-apply: the orgs and accounts an audit export names, in every tenant', () =>
    Promise.all([
      orgIds.length
        ? db.select({ id: organizations.id, status: organizations.status, deletedAt: organizations.deletedAt }).from(organizations).where(inArray(organizations.id, orgIds))
        : [],
      profileIds.length ? db.select({ id: profiles.id, deletedAt: profiles.deletedAt }).from(profiles).where(inArray(profiles.id, profileIds)) : [],
    ]),
  );
  const orgsNow = new Map(orgRows.map((r) => [r.id, r]));
  const profilesNow = new Map(profileRows.map((r) => [r.id, r]));

  const outcomes: ReapplyOutcome[] = [];
  for (const step of plan.steps) {
    try {
      const result =
        step.kind === 'access' ? await reapplyAccess(step.event, opts.apply) :
        step.kind === 'account.delete' ? await reapplyAccount(step.profileId) : step.kind === 'org.restore' ? await reapplyRestore(step) : await reapplyOrg(step);
      outcomes.push({ step, result });
    } catch (err) {
      outcomes.push({ step, result: `failed: ${err instanceof Error ? err.message : String(err)}`, failed: true });
    }
  }
  return outcomes;

  async function reapplyRestore(step: Extract<ReapplyStep, { kind: 'org.restore' }>): Promise<string> {
    const restored = `restored at ${step.restoredAt.toISOString()}`;
    if (!orgsNow.has(step.orgId)) return `nothing to do: not in this database (${restored}; created after the restore point, or purged since)`;
    const { outcome, deletedAt } = await reapplyOrgRestore({ ...step, apply: opts.apply });
    if (outcome === 'not-found') return 'nothing to do: no longer in this database';
    if (outcome === 'unchanged') return 'already active';
    return `${opts.apply ? 'restored' : 'would restore'} (deleted_at ${deletedAt?.toISOString() ?? 'none'}, ${restored} after it)`;
  }

  async function reapplyOrg(step: Extract<ReapplyStep, { kind: 'org.delete' | 'org.purge' }>): Promise<string> {
    const org = orgsNow.get(step.orgId);
    if (!org) return 'nothing to do: not in this database (purged before the restore point, or created after it)';
    const already = org.status === 'deleted' && org.deletedAt?.getTime() === step.deletedAt.getTime();
    const purge = step.kind === 'org.purge' || purgeAfter(step.deletedAt) <= now;
    const deletion = already ? 'already deleted' : `${opts.apply ? 'deleted' : 'would delete'} (deleted_at ${step.deletedAt.toISOString()}, was ${org.status})`;
    if (!opts.apply) return purge ? `${deletion}; would purge now` : `${deletion}; purge due ${purgeAfter(step.deletedAt).toISOString()}`;

    if ((await reapplyOrgDeletion(step)) === 'not-found') return 'nothing to do: no longer in this database';
    if (!purge) return `${deletion}; purge due ${purgeAfter(step.deletedAt).toISOString()}`;
    const purged = await purgeOrgNow(step.orgId, now);
    if (!purged) return `${deletion}; another process is purging it`;
    if (purged.skipped) return `${deletion}; not purged: its window hasn't passed`;
    const rows = Object.values(purged.deleted).reduce((a, b) => a + b, 0);
    return `${deletion}; purged (${rows} row(s), ${purged.dataKeysDestroyed} data key(s) destroyed)`;
  }

  async function reapplyAccount(profileId: string): Promise<string> {
    const profile = profilesNow.get(profileId);
    if (!profile) return 'nothing to do: no such account in this database (created after the restore point)';
    if (profile.deletedAt) return 'already deleted';
    if (!opts.apply) return 'would delete the account';
    try {
      const { reassigned } = await reapplyAccountDeletion(profileId);
      return `deleted the account${reassigned.length ? `; content moved in ${reassigned.length} org(s)` : ''}`;
    } catch (err) {
      if (err instanceof AccessChangeError && err.status === 404) return 'already deleted';
      throw err;
    }
  }
}
