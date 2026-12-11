import { hostNameRefusal, type HostPolicy } from '@/lib/net/host-policy';
import type { CheckStatus, ConnectionCheck, ConnectionTestResult, TableInfo, WarehouseAdapter } from './types';

// Helpers every adapter's "Test connection" and list_tables share: an ordered
// checklist, deadlines, redaction of secrets from engine messages, and the
// name-or-description table filter (as Snowflake's list_tables does it).

export interface CheckDefinition {
  id: string;
  label: string;
}

/**
 * Why `policy` refuses the host `settings` name, for a clear error when they
 * are saved (pass hostPolicyForOrg(orgId)); null when it doesn't. By the
 * name alone: connect and test check the resolved addresses as well.
 */
export function connectionHostProblem<S>(adapter: WarehouseAdapter<S>, settings: S, policy: HostPolicy): string | null {
  const host = adapter.host(settings);
  return host === null ? null : (hostNameRefusal(host, policy)?.message ?? null);
}

/** An ordered checklist; checks never set read "Not checked: an earlier step failed." */
export class CheckList {
  private readonly results = new Map<string, Omit<ConnectionCheck, 'id' | 'label'>>();

  constructor(private readonly order: readonly CheckDefinition[]) {}

  set(id: string, status: CheckStatus, message: string, extra: { notes?: string[]; fix?: string } = {}): void {
    if (!this.order.some((c) => c.id === id)) throw new Error(`Unknown check: ${id}`);
    this.results.set(id, {
      status,
      message,
      ...(extra.notes && extra.notes.length > 0 && { notes: extra.notes }),
      ...(extra.fix && { fix: extra.fix }),
    });
  }

  has(id: string): boolean {
    return this.results.has(id);
  }

  /** The first check not yet set, where a timeout or crash stopped the test. */
  firstUnset(): string | undefined {
    return this.order.find((c) => !this.results.has(c.id))?.id;
  }

  result(): ConnectionTestResult {
    const checks = this.order.map(({ id, label }) => ({
      id,
      label,
      ...(this.results.get(id) ?? { status: 'unknown' as const, message: 'Not checked: an earlier step failed.' }),
    }));
    return { ok: checks.every((c) => c.status !== 'fail'), checks };
  }
}

export class DeadlineError extends Error {
  constructor(message = 'Timed out') {
    super(message);
    this.name = 'DeadlineError';
  }
}

/** `promise`, or a DeadlineError once `deadline` (epoch ms) passes. */
export function beforeDeadline<T>(promise: Promise<T>, deadline: number): Promise<T> {
  const ms = Math.max(0, deadline - Date.now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Replaces every occurrence of each non-empty secret in `text`, however short:
 * engine messages must never reach the browser with one. Longest first, so a
 * secret that contains another is redacted whole.
 */
export function redactSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  return secrets
    .filter((s): s is string => Boolean(s))
    .sort((a, b) => b.length - a.length)
    .reduce((out, s) => out.split(s).join('[redacted]'), text);
}

/** SQL LIKE pattern (`%` any run, `_` any character) as a case-insensitive regex; anchored unless `substring`. */
export function likeToRegExp(pattern: string, substring = false): RegExp {
  const body = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/%/g, '[\\s\\S]*')
    .replace(/_/g, '[\\s\\S]');
  return new RegExp(substring ? body : `^${body}$`, 'i');
}

/** Tables whose name matches the LIKE pattern, or whose description contains it. */
export function filterTables(tables: TableInfo[], pattern: string | undefined): TableInfo[] {
  if (!pattern) return tables;
  const byName = likeToRegExp(pattern);
  const inDescription = likeToRegExp(pattern, true);
  return tables.filter((t) => byName.test(t.name) || inDescription.test(t.description ?? ''));
}
