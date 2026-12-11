import { describe, expect, it, vi } from 'vitest';
import { EXPORT_ROW_CAP, keysetCsvStream } from '@/lib/admin-log-export';
import { db } from '@/lib/db';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { parseAuditExport, parseCsv, planReapply, purgesAfterExport, type ExportedEvent } from './reapply-deletions';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const PROFILE = '33333333-3333-4333-8333-333333333333';
const DAY = 24 * 60 * 60 * 1000;

type Row = { createdAt: string; actorEmail: string; action: string; target: string | null; metadata: Record<string, unknown> | null };

/** The audit export's CSV, written by the export's own code (the route's columns). */
async function exportCsv(rows: Row[]): Promise<string> {
  const stream = keysetCsvStream<Row>({
    columns: ['created_at', 'actor_email', 'action', 'target', 'metadata'],
    toRow: (e) => [e.createdAt, e.actorEmail, e.action, e.target, e.metadata],
    fetchPage: async () => ({ items: rows, nextCursor: null }),
  });
  return new Response(stream).text();
}

const event = (action: string, at: string, target: string | null, metadata: Record<string, unknown> | null = null): ExportedEvent => ({
  createdAt: new Date(at),
  actorEmail: 'x@example.test',
  action,
  target,
  metadata,
});

describe('parseAuditExport', () => {
  it('reads the CSV the admin export writes, keeping only the deletion actions', async () => {
    const csv = await exportCsv([
      { createdAt: '2026-11-02T10:00:00.000Z', actorEmail: 'system:org-purge', action: 'org.purge', target: ORG, metadata: { slug: 'a,"b"', deletedAt: '2026-10-01T00:00:00.000Z' } },
      { createdAt: '2026-11-01T10:00:00.000Z', actorEmail: `deleted-user:${PROFILE}`, action: 'user.delete_account', target: `deleted-user:${PROFILE}`, metadata: null },
      { createdAt: '2026-10-31T10:00:00.000Z', actorEmail: '-ops@example.test', action: 'org.delete', target: OTHER, metadata: { note: 'line\r\nbreak' } },
      { createdAt: '2026-10-30T10:00:00.000Z', actorEmail: 'ops@example.test', action: 'user.add', target: 'a@example.test', metadata: null },
    ]);
    const events = parseAuditExport(csv);
    expect(events.map((e) => e.action)).toEqual(['org.purge', 'user.delete_account', 'org.delete']);
    expect(events[0]).toEqual({
      createdAt: new Date('2026-11-02T10:00:00.000Z'),
      actorEmail: 'system:org-purge',
      action: 'org.purge',
      target: ORG,
      metadata: { slug: 'a,"b"', deletedAt: '2026-10-01T00:00:00.000Z' },
    });
    expect(events[1].metadata).toBeNull();
    // The export's formula guard is undone.
    expect(events[2].actorEmail).toBe('-ops@example.test');
    expect(events[2].metadata).toEqual({ note: 'line\r\nbreak' });
  });

  it('binds org-less CSVs and rejects conflicting org identifiers', async () => {
    const csv = await exportCsv([{ createdAt: '2026-11-01T00:00:00Z', actorEmail: 'u@example.test', action: 'api_token.revoke', target: PROFILE, metadata: null }]);
    expect(parseAuditExport(csv, OTHER)[0].orgId).toBe(OTHER);
    const jsonl = JSON.stringify({ org_id: OTHER, created_at: '2026-11-01T00:00:00Z', action: 'api_token.revoke', target: PROFILE });
    expect(() => parseAuditExport(jsonl, ORG)).toThrow(/does not match/);
    expect(() => parseAuditExport(csv, 'bad-org')).toThrow(/Invalid export org/);
  });

  it('reads JSON lines', () => {
    const jsonl = [
      JSON.stringify({ created_at: '2026-11-01T10:00:00Z', actor_email: 'a@example.test', action: 'org.delete', target: ORG, metadata: { purgeAfter: '2026-12-01T10:00:00.000Z' } }),
      '',
      JSON.stringify({ created_at: '2026-11-01T11:00:00Z', action: 'audit.export', target: null, metadata: null }),
    ].join('\n');
    expect(parseAuditExport(jsonl)).toEqual([
      { createdAt: new Date('2026-11-01T10:00:00Z'), actorEmail: 'a@example.test', action: 'org.delete', target: ORG, metadata: { purgeAfter: '2026-12-01T10:00:00.000Z' } },
    ]);
  });

  it('refuses a file it cannot read whole, naming the row', () => {
    expect(() => parseAuditExport('a,b\r\n1,2')).toThrow(/no created_at column/);
    expect(() => parseAuditExport('created_at,actor_email,action,target,metadata\r\nyesterday,a,org.delete,x,')).toThrow(/Row 2: [^]*timestamp/);
    expect(() => parseAuditExport('created_at,action,target,metadata\r\n2026-11-01T00:00:00Z,org.delete,x,{oops')).toThrow(/Row 2: metadata/);
    expect(() => parseAuditExport('{"created_at":"2026-11-01T00:00:00Z"}\n{')).toThrow(/Line 1/);
    expect(() => parseCsv('a,"b')).toThrow(/cut short/);
    const row = '\r\n2026-11-01T00:00:00Z,a,user.add,,';
    expect(() => parseAuditExport('created_at,actor_email,action,target,metadata' + row.repeat(EXPORT_ROW_CAP))).toThrow(/cut at its cap/);
    expect(parseAuditExport('created_at,actor_email,action,target,metadata' + row.repeat(EXPORT_ROW_CAP - 1))).toEqual([]);
  });
});

describe('planReapply', () => {
  it('keeps revocations and their later reversals across all orgs in time order', () => {
    const actions = ['user.disable', 'user.enable', 'user.remove', 'user.add_accept', 'user.role_change', 'api_token.revoke', 'share_link.revoke'];
    const rows = actions.map((action, i) => ({
      org_id: action === 'user.disable' || action === 'user.enable' ? SINGLE_ORG_ID : OTHER, created_at: `2026-11-01T00:00:0${i}Z`, action,
      target: action === 'api_token.revoke' || action === 'share_link.revoke' ? PROFILE : 'u@example.test',
      metadata: action === 'user.role_change' ? { to: 'member' } : action === 'user.add_accept' ? { role: 'member' } : action === 'share_link.revoke' ? { linkDigest: 'abcdef012345' } : null,
    }));
    const events = parseAuditExport(rows.reverse().map((row) => JSON.stringify(row)).join('\n'));
    expect(events).toHaveLength(7);
    const plan = planReapply(events);
    expect(plan.skipped).toEqual([]);
    expect(plan.steps.map((s) => s.kind)).toEqual(actions.map(() => 'access'));
    expect(plan.steps.map((s) => s.kind === 'access' && s.event.action)).toEqual(actions);
    expect(plan.steps.slice(2).every((s) => s.kind === 'access' && s.event.orgId === OTHER)).toBe(true);
  });

  it('refuses malformed revocations instead of silently under-applying', () => {
    expect(() => planReapply([{ ...event('share_link.revoke', '2026-11-01', PROFILE, {}), orgId: OTHER }])).toThrow(/linkDigest/);
    expect(() => planReapply([{ ...event('user.role_change', '2026-11-01', 'u@example.test', { to: 'superuser' }), orgId: OTHER }])).toThrow(/role/);
  });
  it('refuses access events from an export not bound to an org', () => {
    const unbound = parseAuditExport('created_at,actor_email,action,target,metadata\r\n2026-11-01T00:00:00Z,a,user.remove,u@example.test,');
    expect(() => planReapply(unbound)).toThrow(/not bound to an org/);
    const bound = parseAuditExport('created_at,actor_email,action,target,metadata\r\n2026-11-01T00:00:00Z,a,user.remove,u@example.test,', SINGLE_ORG_ID);
    expect(planReapply(bound).steps).toHaveLength(1);
  });
  it('re-deletes an org with its original deletion time, from purgeAfter', () => {
    const deletedAt = new Date('2026-11-01T10:00:00.123Z');
    const purgeAfter = new Date(deletedAt.getTime() + 30 * DAY).toISOString();
    const plan = planReapply([event('org.delete', '2026-11-01T10:00:00.100Z', ORG, { purgeAfter })]);
    expect(plan).toEqual({ steps: [{ kind: 'org.delete', orgId: ORG, deletedAt }], skipped: [] });
  });

  it('follows each org to its last event, in time order whatever the file order', () => {
    const plan = planReapply([
      event('org.delete', '2026-11-05T00:00:00Z', ORG),
      event('org.restore', '2026-11-02T00:00:00Z', ORG),
      event('org.delete', '2026-11-01T00:00:00Z', ORG),
      event('org.restore', '2026-11-03T00:00:00Z', OTHER),
      event('org.delete', '2026-11-01T00:00:00Z', OTHER),
    ]);
    expect(plan.steps).toEqual([
      { kind: 'org.delete', orgId: ORG, deletedAt: new Date('2026-11-05T00:00:00Z') },
      { kind: 'org.restore', orgId: OTHER, restoredAt: new Date('2026-11-03T00:00:00Z') },
    ]);
    expect(plan.skipped).toEqual([]);
  });

  it('purges an org whose purge was undone, with the deletion time the purge recorded', () => {
    const plan = planReapply([
      event('org.delete', '2026-10-01T00:00:00Z', ORG),
      event('org.purge', '2026-11-01T00:00:00Z', ORG, { deletedAt: '2026-10-01T00:00:00.500Z' }),
    ]);
    expect(plan.steps).toEqual([{ kind: 'org.purge', orgId: ORG, deletedAt: new Date('2026-10-01T00:00:00.500Z') }]);
  });

  it('identifies an account by the profile id in its pseudonym, once, after the orgs', () => {
    const pseudonym = `deleted-user:${PROFILE.toUpperCase()}`;
    const plan = planReapply([
      event('user.delete_account', '2026-11-01T00:00:00Z', pseudonym),
      { ...event('user.delete_account', '2026-11-01T00:00:00Z', null), actorEmail: pseudonym },
      event('user.delete_account', '2026-11-01T00:00:00Z', 'someone@example.test'),
      event('org.delete', '2026-11-02T00:00:00Z', ORG),
    ]);
    expect(plan.steps).toEqual([
      { kind: 'org.delete', orgId: ORG, deletedAt: new Date('2026-11-02T00:00:00Z') },
      { kind: 'account.delete', profileId: PROFILE },
    ]);
    expect(plan.skipped).toEqual(['user.delete_account at 2026-11-01T00:00:00.000Z: no deleted-user:<profile id> to identify the account']);
  });

  it('ignores tenant lifecycle events even when their slug looks like another org id', () => {
    expect(planReapply([{ ...event('org.delete', '2026-11-01', ORG), orgId: OTHER }])).toEqual({ steps: [], skipped: [] });
  });

  it("skips org events from an org's own log (slug targets) and never touches the deployment org", () => {
    const plan = planReapply([event('org.delete', '2026-11-01T00:00:00Z', 'acme'), event('org.delete', '2026-11-01T00:00:00Z', SINGLE_ORG_ID)]);
    expect(plan.steps).toEqual([]);
    expect(plan.skipped).toEqual([`org.delete at 2026-11-01T00:00:00.000Z: target "acme" is not an org id (export the deployment org's audit log)`]);
  });
});

describe('purgesAfterExport', () => {
  it('reads an export of 200,000 events without overflowing the stack', async () => {
    // Stands in for the org.purge query; only the events' latest timestamp feeds it.
    const query = { from: () => query, where: () => query, orderBy: async () => [] };
    const select = vi.spyOn(db, 'select').mockReturnValue(query as never);
    try {
      const start = Date.parse('2026-01-01T00:00:00Z');
      const events = Array.from({ length: 200_000 }, (_, i) => event('org.delete', new Date(start + i * 1000).toISOString(), ORG));
      await expect(purgesAfterExport(events, { steps: [], skipped: [] })).resolves.toEqual([]);
      expect(select).toHaveBeenCalledTimes(1);
    } finally {
      select.mockRestore();
    }
  });
});
