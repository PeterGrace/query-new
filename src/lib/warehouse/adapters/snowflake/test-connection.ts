import type snowflake from 'snowflake-sdk';
import type { WarehouseSection } from '@/lib/org-config/warehouse';
import type { DecryptedCredentials } from '@/types';
import { createConnection, destroyConnection, executeQuery } from './connection';
import { resolveWarehouseCredentials, WarehouseConnectionError } from './resolve';
import type { QueryDeadline } from '../../deadlines';
import { QueryTimeoutError } from '../../errors';

// "Test connection" in Settings → Warehouse: logs in with settings an admin
// has not saved yet, on a throwaway connection (never the pool), and reports
// each check in plain words. Every message is built here or redacted: none
// may carry the token, password or key.

export type CheckStatus = 'pass' | 'fail' | 'unknown';

export type CheckId = 'credentials' | 'connect' | 'query' | 'warehouse' | 'database' | 'schemas' | 'readOnly';

export interface ConnectionCheck {
  id: CheckId;
  label: string;
  status: CheckStatus;
  message: string;
  /** Worth knowing, but not a failure (the read-only check's side effects). */
  notes?: string[];
}

export interface ConnectionTestResult {
  /** No check failed. A read-only check that couldn't tell ('unknown') doesn't fail the test. */
  ok: boolean;
  checks: ConnectionCheck[];
}

type Row = Record<string, unknown>;

export interface ConnectionTestDeps {
  resolveCredentials: (section: WarehouseSection, orgId: string) => Promise<DecryptedCredentials | null>;
  connect: (credentials: DecryptedCredentials) => Promise<snowflake.Connection>;
  /** Cancels the statement on Snowflake at `deadline`: what's left of the test, or of the read-only check. */
  query: (connection: snowflake.Connection, sql: string, deadline: QueryDeadline) => Promise<Row[]>;
  destroy: (connection: snowflake.Connection) => Promise<void>;
  /** For the whole test, login included, except the read-only check. */
  timeoutMs: number;
  /** For the read-only check, from when it starts. */
  readOnlyTimeoutMs: number;
  /** The read-only check also ends at timeoutMs, so that bounds the whole test (the adapter's test()). */
  readOnlyWithinTimeout?: boolean;
}

export const CONNECTION_TEST_TIMEOUT_MS = 30_000;
export const READ_ONLY_TIMEOUT_MS = 90_000;

export const defaultConnectionTestDeps: ConnectionTestDeps = {
  resolveCredentials: (section, orgId) => resolveWarehouseCredentials(orgId, { org: { warehouse: section } }),
  // Per HTTP request (the SDK's default is minutes), so an abandoned login
  // doesn't hang on long after the test's own deadline has answered.
  connect: (credentials) => createConnection(credentials, { timeout: CONNECTION_TEST_TIMEOUT_MS }),
  query: async (connection, sql, deadline) => (await executeQuery(connection, sql, undefined, deadline)).rows,
  destroy: destroyConnection,
  timeoutMs: CONNECTION_TEST_TIMEOUT_MS,
  readOnlyTimeoutMs: READ_ONLY_TIMEOUT_MS,
};

const LABELS: Record<CheckId, string> = {
  credentials: 'Secret',
  connect: 'Sign in',
  query: 'Run a query',
  warehouse: 'Warehouse',
  database: 'Database and schema',
  schemas: 'Visible schemas',
  readOnly: 'Read-only role',
};

const ORDER: CheckId[] = ['credentials', 'connect', 'query', 'warehouse', 'database', 'schemas', 'readOnly'];

class TimeoutError extends Error {}

/** `promise`, or a TimeoutError once `deadline` passes. */
function beforeDeadline<T>(promise: Promise<T>, deadline: number): Promise<T> {
  const ms = Math.max(0, deadline - Date.now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * deps.query, cancelled on Snowflake when `deadline` passes, and a TimeoutError
 * then whichever timer fires first (the statement's QueryTimeoutError included).
 */
function probe(deps: ConnectionTestDeps, connection: snowflake.Connection, sql: string, deadline: number): Promise<Row[]> {
  const stop = new AbortController();
  const statement = deps.query(connection, sql, { timeoutMs: Math.max(1, deadline - Date.now()), signal: stop.signal });
  return beforeDeadline(statement, deadline).catch((error: unknown) => {
    // Our timer can fire a moment before the statement's: cancel it now, before the connection is closed.
    stop.abort();
    throw error instanceof QueryTimeoutError ? new TimeoutError() : error;
  });
}

/** The SDK's error code (390100, 401001, ...), from our wrapper's cause or the error itself. */
function errorCode(error: unknown): string {
  const cause = error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
  const code = cause?.code ?? (error as { code?: unknown } | undefined)?.code;
  return code === undefined || code === null ? '' : String(code);
}

function errorText(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause instanceof Error) return cause.message;
  return error instanceof Error ? error.message : String(error);
}

/** Quoted identifier for a name Snowflake gave us (CURRENT_ROLE(), SHOW GRANTS). */
function quoteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function quoteString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Plain explanation of a failed login. */
function describeLoginError(error: unknown, section: WarehouseSection, timeoutMs: number): string {
  if (error instanceof TimeoutError) {
    return `No answer from Snowflake within ${Math.round(timeoutMs / 1000)}s. Check the account identifier ("${section.account}") and that this server can reach Snowflake.`;
  }
  switch (errorCode(error)) {
    case '390100':
      return `Authentication failed: Snowflake rejected the ${section.auth.mode === 'pat' ? 'token' : 'password'} for user "${section.username}".`;
    case '390144':
      return `Key-pair authentication failed: the private key doesn't match the public key set on user "${section.username}", or the user doesn't exist.`;
    case '390189':
      return `Role "${section.role ?? ''}" doesn't exist or isn't granted to user "${section.username}".`;
    case '390422':
      return "Snowflake's network policy doesn't allow connections from this server's IP address.";
    case '401001':
      return `Couldn't reach Snowflake account "${section.account}". Check the account identifier (orgname-accountname, or the account locator with its region) and this server's network access.`;
    case '401002':
    case '401003':
      return `Snowflake refused the request for account "${section.account}": the account identifier is probably wrong.`;
    default:
      return `Could not sign in: ${errorText(error)}`;
  }
}

// Can change anything in the account.
const ADMIN_ROLES = new Set(['ACCOUNTADMIN', 'ORGADMIN', 'SECURITYADMIN', 'SYSADMIN', 'USERADMIN']);
// Bounds the walk down a large role hierarchy: SHOW GRANTS lookups in all.
const MAX_LOOKUPS = 100;
// SHOW GRANTS lookups in flight at once, per level of the hierarchy.
const LOOKUP_CONCURRENCY = 8;
const MAX_LISTED = 5;

// Objects that hold data (or load it, like a pipe or task, or run DML with
// their owner's rights, like an alert): any privilege on them beyond these
// reads can change it.
const DATA_OBJECTS = new Set([
  'TABLE', 'VIEW', 'MATERIALIZED_VIEW', 'DYNAMIC_TABLE', 'EXTERNAL_TABLE', 'ICEBERG_TABLE', 'EVENT_TABLE', 'HYBRID_TABLE',
  'STAGE', 'STREAM', 'PIPE', 'TASK', 'ALERT', 'SEMANTIC_VIEW',
]);
const DATA_READ_PRIVILEGES = new Set(['SELECT', 'REFERENCES', 'READ', 'MONITOR', 'USAGE']);
const CONTAINER_READ_PRIVILEGES = new Set(['USAGE', 'REFERENCE_USAGE', 'IMPORTED PRIVILEGES']);
const ACCOUNT_DATA_PRIVILEGES = new Set([
  'MANAGE GRANTS', 'IMPORT SHARE', 'OVERRIDE SHARE RESTRICTIONS', 'EXECUTE TASK', 'EXECUTE MANAGED TASK', 'EXECUTE ALERT',
]);
// Account-level feature access: what Snowflake grants PUBLIC by default.
const ACCOUNT_FEATURE_PRIVILEGES = new Set([
  'BIND SERVICE ENDPOINT', 'EXECUTE AGENT TASK', 'MANAGE ARTIFACT PUBLICATION', 'USE AI FUNCTIONS', 'VIEW LINEAGE',
  'MANAGE ACCESS ON CHART ARTIFACTS', 'MANAGE ACCESS ON DASHBOARD ARTIFACTS', 'MANAGE ACCESS ON FILE ARTIFACTS',
  'MANAGE ACCESS ON REPORT ARTIFACTS', 'MANAGE ACCESS ON THREAD ARTIFACTS',
]);
// Feature access on objects that hold no data: run a function, model or
// agent, use a Snowflake class, pull a container image or a Python package
// (SNOWFLAKE.SNOWPARK's shared Anaconda and PyPI repositories).
const FEATURE_GRANTS = new Map<string, Set<string>>([
  ['CLASS', new Set(['INSTANTIATE', 'USAGE'])],
  ['FUNCTION', new Set(['USAGE'])],
  ['MODEL', new Set(['USAGE'])],
  ['AI_GATEWAY', new Set(['USAGE'])],
  ['CORTEX_AGENT', new Set(['USAGE'])],
  ['IMAGE_REPOSITORY', new Set(['READ'])],
  ['ARTIFACT_REPOSITORY', new Set(['READ'])],
]);
// Owning a role lets the owner grant it to itself; owning a user lets it set
// the user's keys or password and sign in as it.
const OWNED_PRINCIPALS = new Map([
  ['ROLE', "can grant itself that role's privileges"],
  ['DATABASE_ROLE', "can grant itself that role's privileges"],
  ['APPLICATION_ROLE', "can grant itself that role's privileges"],
  ['USER', 'can change its credentials and sign in as it'],
]);

/**
 * What a grant lets the role do. 'data': create, change or delete data (or
 * the objects, roles and grants around it), which fails the check.
 * 'warehouse', 'policy', 'procedure': side effects worth a note.
 * 'unrecognized': not known to be harmless, so the check can't pass. 'stage':
 * USAGE on a stage, which can't pass either: on an external stage it lets the
 * role unload to the bucket with COPY INTO, and grants don't say whether a
 * stage is external. null: reads, and the feature access listed above.
 */
type GrantKind = 'data' | 'warehouse' | 'policy' | 'procedure' | 'unrecognized' | 'stage';

function classifyGrant(privilege: string, grantedOn: string): GrantKind | null {
  const all = privilege === 'OWNERSHIP' || privilege === 'ALL' || privilege === 'ALL PRIVILEGES';
  const monitor = privilege === 'MONITOR' || privilege.startsWith('MONITOR ');
  if (grantedOn === 'DATABASE' || grantedOn === 'SCHEMA') {
    if (all || privilege.startsWith('CREATE ') || privilege === 'MODIFY' || privilege === 'ADD SEARCH OPTIMIZATION') return 'data';
    return monitor || CONTAINER_READ_PRIVILEGES.has(privilege) ? null : 'unrecognized';
  }
  if (grantedOn === 'STAGE' && privilege === 'USAGE') return 'stage';
  if (DATA_OBJECTS.has(grantedOn)) return DATA_READ_PRIVILEGES.has(privilege) ? null : 'data';
  if (OWNED_PRINCIPALS.has(grantedOn) && privilege === 'OWNERSHIP') return 'data';
  if (privilege === 'APPLY' && (grantedOn === 'TAG' || grantedOn.endsWith('POLICY'))) return 'policy';
  if (privilege === 'APPLY TAG' || (privilege.startsWith('APPLY ') && privilege.endsWith(' POLICY'))) return 'policy';
  if (grantedOn === 'ACCOUNT') {
    if (privilege.startsWith('CREATE ') || ACCOUNT_DATA_PRIVILEGES.has(privilege)) return 'data';
    return monitor || ACCOUNT_FEATURE_PRIVILEGES.has(privilege) ? null : 'unrecognized';
  }
  if (grantedOn === 'WAREHOUSE') {
    if (all || privilege === 'MODIFY' || privilege === 'APPLYBUDGET') return 'warehouse';
    return monitor || privilege === 'USAGE' || privilege === 'OPERATE' ? null : 'unrecognized';
  }
  if (privilege === 'USAGE' && grantedOn === 'PROCEDURE') return 'procedure';
  if (monitor || FEATURE_GRANTS.get(grantedOn)?.has(privilege)) return null;
  return 'unrecognized';
}

/** CURRENT_SECONDARY_ROLES(): '{"roles":"A,B","value":"ALL"}'. Null when it can't be read. */
function parseSecondaryRoles(value: unknown): string[] | null {
  if (value === null || value === undefined || value === '') return [];
  try {
    const parsed = JSON.parse(String(value)) as { roles?: unknown };
    if (typeof parsed.roles !== 'string') return null;
    return parsed.roles.split(',').map((r) => r.trim()).filter(Boolean);
  } catch {
    return null;
  }
}

type RoleKind = 'ROLE' | 'DATABASE ROLE' | 'APPLICATION ROLE';

interface RoleRef {
  kind: RoleKind;
  name: string;
}

// granted_on of a USAGE grant that hands the role another role to walk.
const ROLE_GRANTS = new Map<string, RoleKind>([
  ['ROLE', 'ROLE'],
  ['DATABASE_ROLE', 'DATABASE ROLE'],
  ['APPLICATION_ROLE', 'APPLICATION ROLE'],
]);

function roleLabel(ref: RoleRef): string {
  return `${ref.kind.toLowerCase()} ${ref.name}`;
}

/**
 * SHOW GRANTS for a role, or null for a name that can't be one. Database and
 * application role names are used as SHOW GRANTS returned them, already
 * qualified and quoted (SNOWFLAKE."CORTEX-MODEL-ROLE-ALL"). They come from
 * Snowflake, but a ; or line break never reaches the SQL.
 */
function showGrantsSql(ref: RoleRef): string | null {
  if (ref.name === '' || /[;\r\n]/.test(ref.name)) return null;
  return ref.kind === 'ROLE' ? `SHOW GRANTS TO ROLE ${quoteIdentifier(ref.name)}` : `SHOW GRANTS TO ${ref.kind} ${ref.name}`;
}

/** Runs fn over items, at most `limit` at a time. */
async function eachBounded<T>(items: T[], limit: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Grants of one kind, by the object they are on: the privileges and the roles they came through. */
type Findings = Map<string, { on: string; privileges: Set<string>; via: Set<string>; why?: string }>;

function addFinding(findings: Findings, privilege: string, grantedOn: string, name: string, via: string) {
  const key = JSON.stringify([grantedOn, name]);
  const finding = findings.get(key) ?? { on: `${grantedOn.toLowerCase().replace(/_/g, ' ')} ${name}`, privileges: new Set(), via: new Set() };
  finding.privileges.add(privilege);
  finding.via.add(via);
  if (privilege === 'OWNERSHIP') finding.why ??= OWNED_PRINCIPALS.get(grantedOn);
  findings.set(key, finding);
}

function describeFindings(findings: Findings): string[] {
  return [...findings.values()].map(
    (f) => `${[...f.privileges].join(', ')} on ${f.on} (via ${listSome([...f.via], ', ')})${f.why ? `: ${f.why}` : ''}`,
  );
}

interface GrantReport {
  adminRole: string | null;
  data: Findings;
  warehouse: Findings;
  policy: Findings;
  /** Grants not known to be harmless: the check can't pass with them. */
  unrecognized: Findings;
  /** USAGE on stages: writes if the stage is external, so the check can't pass with them. */
  stage: Findings;
  /** Procedure name → roles it is callable through. */
  procedures: Map<string, Set<string>>;
  /** Roles whose grants couldn't be read (no privilege, odd name, unknown kind). */
  uninspected: string[];
  /** Roles not looked up: past MAX_LOOKUPS or the read-only check's deadline. */
  notReached: string[];
  capped: boolean;
  timedOut: boolean;
}

/**
 * Walks the grants of the session's roles (primary, secondary and PUBLIC,
 * which every user has) and every role, database role and application role
 * they inherit, breadth-first, each level's lookups in parallel. Never
 * throws: a lookup `query` times out (TimeoutError) leaves the rest of the tree
 * not reached.
 */
async function inspectGrants(query: (sql: string) => Promise<Row[]>, roles: string[]): Promise<GrantReport> {
  const report: GrantReport = {
    adminRole: null,
    data: new Map(),
    warehouse: new Map(),
    policy: new Map(),
    unrecognized: new Map(),
    stage: new Map(),
    procedures: new Map(),
    uninspected: [],
    notReached: [],
    capped: false,
    timedOut: false,
  };
  const seen = new Set<string>();
  let lookups = 0;
  let level: RoleRef[] = roles.map((name) => ({ kind: 'ROLE', name }));
  while (level.length > 0) {
    const toRead: RoleRef[] = [];
    for (const ref of level) {
      const key = `${ref.kind}:${ref.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (ref.kind === 'ROLE' && ADMIN_ROLES.has(ref.name.toUpperCase())) {
        report.adminRole ??= ref.name;
      } else if (report.timedOut) {
        report.notReached.push(roleLabel(ref));
      } else if (lookups >= MAX_LOOKUPS) {
        report.capped = true;
        report.notReached.push(roleLabel(ref));
      } else {
        lookups++;
        toRead.push(ref);
      }
    }
    // Filled out of order; read in order below so findings are listed the same way every run.
    const grantsOf: (Row[] | undefined)[] = [];
    await eachBounded(toRead, LOOKUP_CONCURRENCY, async (ref, index) => {
      const sql = showGrantsSql(ref);
      if (!sql) {
        report.uninspected.push(roleLabel(ref));
        return;
      }
      if (report.timedOut) {
        report.notReached.push(roleLabel(ref));
        return;
      }
      try {
        // `query` throws TimeoutError at the read-only check's deadline itself;
        // a second timer here could fire first and close the connection before
        // the statement is cancelled.
        grantsOf[index] = await query(sql);
      } catch (error) {
        if (error instanceof TimeoutError) {
          report.timedOut = true;
          report.notReached.push(roleLabel(ref));
        } else {
          report.uninspected.push(roleLabel(ref));
        }
      }
    });
    level = [];
    toRead.forEach((ref, index) => {
      for (const grant of grantsOf[index] ?? []) {
        const privilege = String(grant.privilege ?? '').toUpperCase();
        const grantedOn = String(grant.granted_on ?? '').toUpperCase();
        const name = String(grant.name ?? '');
        const roleKind = ROLE_GRANTS.get(grantedOn);
        if (privilege === 'USAGE' && roleKind) {
          level.push({ kind: roleKind, name });
          continue;
        }
        // An instance role only reaches the methods of one instance of a
        // Snowflake class (budgets, anomaly detection, ...), like a CLASS
        // grant, and SHOW GRANTS can't read it.
        if (grantedOn === 'INSTANCE_ROLE') continue;
        // A role kind this walk doesn't know how to read.
        if (privilege === 'USAGE' && grantedOn.endsWith('_ROLE')) {
          report.uninspected.push(`${grantedOn.toLowerCase().replace(/_/g, ' ')} ${name}`);
          continue;
        }
        const kind = classifyGrant(privilege, grantedOn);
        if (kind === 'procedure') {
          const via = report.procedures.get(name) ?? new Set();
          report.procedures.set(name, via.add(ref.name));
        } else if (kind) {
          addFinding(report[kind], privilege, grantedOn, name, ref.name);
        }
      }
    });
  }
  return report;
}

/** Side effects a passing (or failing) role still has. */
function grantNotes(report: GrantReport): string[] {
  const notes: string[] = [];
  if (report.warehouse.size > 0) notes.push(`Can change warehouse settings: ${listSome(describeFindings(report.warehouse))}.`);
  if (report.policy.size > 0) notes.push(`Can set tags or policies: ${listSome(describeFindings(report.policy))}.`);
  if (report.procedures.size > 0) {
    const n = report.procedures.size;
    const via = [...new Set([...report.procedures.values()].flatMap((roles) => [...roles]))];
    notes.push(
      `Can call ${n} stored procedure${n === 1 ? '' : 's'} (via ${listSome(via, ', ')}), which run with their owner's rights; the SQL tools never CALL them.`,
    );
  }
  return notes;
}

/** What the walk couldn't see or judge, as sentences; '' when it saw and judged everything. */
function grantGaps(report: GrantReport, readOnlyTimeoutMs: number): string {
  const sentences: string[] = [];
  if (report.timedOut) {
    sentences.push(`Grants couldn't all be read within ${Math.round(readOnlyTimeoutMs / 1000)}s (SHOW GRANTS is slow for roles with many grants).`);
  }
  if (report.notReached.length > 0) {
    sentences.push(`Not reached${report.capped ? ` (more than ${MAX_LOOKUPS} roles to look up)` : ''}: ${listSome(report.notReached)}.`);
  }
  if (report.uninspected.length > 0) sentences.push(`Couldn't be read: ${listSome(report.uninspected)}.`);
  if (report.unrecognized.size > 0) sentences.push(`Not known to be read-only: ${listSome(describeFindings(report.unrecognized))}.`);
  if (report.stage.size > 0) {
    const one = report.stage.size === 1;
    sentences.push(
      `${listSome(describeFindings(report.stage))}: if ${one ? "it's" : 'any is'} an external stage, the role can unload to ${one ? 'it' : 'them'} with COPY INTO.`,
    );
  }
  return sentences.join(' ');
}

function listSome(items: string[], separator = '; '): string {
  const shown = items.slice(0, MAX_LISTED).join(separator);
  return items.length > MAX_LISTED ? `${shown}${separator}and ${items.length - MAX_LISTED} more` : shown;
}

/**
 * Logs in with `section` (its secret resolved server-side) and checks it can
 * serve the SQL tools: SELECT 1, the warehouse, the database and schema,
 * SHOW SCHEMAS, and whether the role is read-only, judged from its grants
 * (nothing is written). Bounded by deps.timeoutMs, then deps.readOnlyTimeoutMs
 * for the read-only check (capped at what's left of timeoutMs with
 * readOnlyWithinTimeout); the connection is always closed, even one that
 * logs in after the deadline.
 */
export async function testWarehouseConnection(
  section: WarehouseSection,
  // Required: a missing org must not fall back to the deployment's (whose env
  // it would read). The eval harness and pack eval cases pass SINGLE_ORG_ID.
  orgId: string,
  deps: ConnectionTestDeps = defaultConnectionTestDeps,
): Promise<ConnectionTestResult> {
  const results = new Map<CheckId, Omit<ConnectionCheck, 'id' | 'label'>>();
  const set = (id: CheckId, status: CheckStatus, message: string, notes: string[] = []) =>
    results.set(id, notes.length > 0 ? { status, message, notes } : { status, message });
  const finish = (): ConnectionTestResult => {
    const checks = ORDER.map((id) => ({
      id,
      label: LABELS[id],
      ...(results.get(id) ?? { status: 'unknown' as const, message: 'Not checked: an earlier step failed.' }),
    }));
    return { ok: checks.every((c) => c.status !== 'fail'), checks };
  };
  const deadline = Date.now() + deps.timeoutMs;

  let credentials: DecryptedCredentials | null;
  try {
    credentials = await beforeDeadline(deps.resolveCredentials(section, orgId), deadline);
  } catch (error) {
    // WarehouseConnectionError names the reference, never its value.
    const message = error instanceof WarehouseConnectionError
      ? error.message.replace(/^Warehouse connection: /, '')
      : `The secret "${section.auth.secretRef}" could not be read.`;
    set('credentials', 'fail', message);
    return finish();
  }
  if (!credentials) {
    set('credentials', 'fail', 'No credentials for these settings.');
    return finish();
  }
  set('credentials', 'pass', `Read ${section.auth.secretRef}${section.auth.privateKeyPassphraseRef ? ` and ${section.auth.privateKeyPassphraseRef}` : ''}.`);

  // Belt and braces: the SDK's messages don't carry credentials, but nothing
  // that reaches the browser may, whatever a future SDK version says.
  const secrets = [credentials.token, credentials.password, credentials.privateKey].filter((s): s is string => Boolean(s));
  const redact = (text: string) => secrets.reduce((out, s) => out.split(s).join('[redacted]'), text);

  const connecting = deps.connect(credentials);
  let connection: snowflake.Connection;
  try {
    connection = await beforeDeadline(connecting, deadline);
  } catch (error) {
    // A login that completes after the deadline is closed, not leaked.
    if (error instanceof TimeoutError) connecting.then((late) => deps.destroy(late)).catch(() => {});
    set('connect', 'fail', redact(describeLoginError(error, section, deps.timeoutMs)));
    return finish();
  }

  const run = (sql: string) => probe(deps, connection, sql, deadline);
  const failure = (error: unknown) =>
    error instanceof TimeoutError
      ? `Timed out: the test stops after ${Math.round(deps.timeoutMs / 1000)}s.`
      : redact(errorText(error));

  try {
    let session: Row;
    try {
      [session] = await run(
        'SELECT 1 AS "OK", CURRENT_ROLE() AS "ROLE", CURRENT_WAREHOUSE() AS "WAREHOUSE", CURRENT_DATABASE() AS "DATABASE", CURRENT_SCHEMA() AS "SCHEMA", CURRENT_SECONDARY_ROLES() AS "SECONDARY_ROLES"',
      );
    } catch (error) {
      set('connect', 'pass', `Signed in to ${section.account} as ${section.username}.`);
      set('query', 'fail', `SELECT 1 failed: ${failure(error)}`);
      return finish();
    }
    const role = str(session?.ROLE);
    set('connect', 'pass', `Signed in to ${section.account} as ${section.username}${role ? ` with role ${role}` : ''}.`);
    set('query', 'pass', 'SELECT 1 ran.');

    // Warehouse: unset in the session when it doesn't exist or the role can't use it.
    const warehouse = str(session?.WAREHOUSE);
    if (!warehouse) {
      set('warehouse', 'fail', `Warehouse "${section.warehouse}" doesn't exist, or role ${role ?? '(none)'} has no USAGE on it.`);
    } else {
      try {
        const rows = await run(`SHOW WAREHOUSES LIKE ${quoteString(warehouse)}`);
        const row = rows.find((r) => r.name === warehouse);
        const suspended = String(row?.state ?? '').toUpperCase() === 'SUSPENDED';
        const autoResume = String(row?.auto_resume ?? '').toLowerCase() === 'true';
        if (row && suspended && !autoResume) {
          set('warehouse', 'fail', `Warehouse ${warehouse} is suspended and auto-resume is off: queries fail until someone resumes it.`);
        } else if (row && suspended) {
          set('warehouse', 'pass', `Warehouse ${warehouse} is suspended; it resumes on the first query.`);
        } else {
          set('warehouse', 'pass', `Warehouse ${warehouse} is available.`);
        }
      } catch (error) {
        if (error instanceof TimeoutError) throw error;
        set('warehouse', 'pass', `Warehouse ${warehouse} is in use; its state couldn't be read.`);
      }
    }

    // Database and schema: unset in the session when they don't exist or the role can't see them.
    const database = str(session?.DATABASE);
    const schema = str(session?.SCHEMA);
    if (!database) {
      set('database', 'fail', `Database "${section.database}" doesn't exist, or role ${role ?? '(none)'} can't see it.`);
    } else if (!schema) {
      set('database', 'fail', `Schema "${section.schema}" doesn't exist in ${database}, or role ${role ?? '(none)'} can't see it.`);
    } else {
      set('database', 'pass', `${database}.${schema} is visible.`);
    }

    // No IN clause: the session's database when it has one, else the account.
    try {
      const count = (await run('SHOW TERSE SCHEMAS')).length;
      const where = database ? `in ${database}` : 'in the account';
      set(
        'schemas',
        count > 0 ? 'pass' : 'fail',
        count > 0
          ? `SHOW SCHEMAS lists ${count} schema${count === 1 ? '' : 's'} ${where}.`
          : `SHOW SCHEMAS lists no schemas ${where}: grant the role USAGE on the schemas to answer from.`,
      );
    } catch (error) {
      if (error instanceof TimeoutError) throw error;
      set('schemas', 'fail', `SHOW SCHEMAS failed: ${failure(error)}`);
    }

    if (!role) {
      set('readOnly', 'unknown', "The session has no role, so its grants can't be checked.");
    } else {
      // Its own budget, from here: SHOW GRANTS can take most of a minute on a role with many grants.
      const readOnlyMs = deps.readOnlyWithinTimeout
        ? Math.min(deps.readOnlyTimeoutMs, Math.max(0, deadline - Date.now()))
        : deps.readOnlyTimeoutMs;
      const secondary = parseSecondaryRoles(session?.SECONDARY_ROLES);
      const readOnlyDeadline = Date.now() + readOnlyMs;
      const report = await inspectGrants(
        (sql) => probe(deps, connection, sql, readOnlyDeadline),
        [role, ...(secondary ?? []), 'PUBLIC'],
      );
      if (secondary === null) report.uninspected.push('secondary roles');
      const gaps = grantGaps(report, readOnlyMs);
      const notes = grantNotes(report);
      const data = describeFindings(report.data);
      if (report.adminRole) {
        set('readOnly', 'fail', `Role ${role} is or inherits ${report.adminRole}, which can change anything. Use a role with only USAGE and SELECT grants.`);
      } else if (data.length > 0) {
        const message = `Role ${role} can change data: ${listSome(data)}. Use a role with only USAGE and SELECT grants.`;
        set('readOnly', 'fail', gaps ? `${message} ${gaps}` : message, notes);
      } else if (gaps) {
        set('readOnly', 'unknown', `No data-changing privileges found${report.timedOut || report.capped ? ' so far' : ''}. ${gaps}`, notes);
      } else {
        set('readOnly', 'pass', `Role ${role} and the roles it inherits can't change data.`, notes);
      }
    }
  } catch (error) {
    // Only a timeout gets here; the step it interrupted stays unchecked.
    const step = ORDER.find((id) => !results.has(id));
    if (step) set(step, 'fail', failure(error));
  } finally {
    await deps.destroy(connection).catch(() => {});
  }
  return finish();
}
