import type { ConnectorSettingsIssue, IntegrationName } from '@/lib/org-config/connector-form';
import { secretRefsOf, validateIntegrationSettings } from '@/lib/org-config/connector-form';
import type { Connector, ConnectorHealth, ConnectorSections, ConnectorType } from './types';

// Settings → Admin → Connectors' "Test": checks one integration's settings as
// submitted, before they are saved. Server-only.

export interface ConnectorCheck {
  /** Valid, and every secret it references resolves. */
  ok: boolean;
  /** Strict validation, as saving would run it. */
  issues: ConnectorSettingsIssue[];
  /** The connectors these settings drive, and their health under them (empty while invalid). */
  connectors: { type: ConnectorType; status: ConnectorHealth['status'] }[];
  /** Each secret reference and why it doesn't resolve (null = it does). Never a value. */
  secrets: { field: string; ref: string; problem: string | null }[];
}

export interface CheckOptions {
  connectors: readonly Connector[];
  /**
   * Why `ref` doesn't resolve, or null when it does. Resolves server-side and
   * keeps the value to itself: this module never sees one.
   */
  secretProblem: (ref: string) => Promise<string | null>;
  /** False for an org that may not use the deployment's env (src/lib/orgs/platform.ts). */
  deploymentEnv: boolean;
}

/**
 * Runs each connector's health() over a config holding only these settings.
 * The connectors they drive are those whose health differs from a config
 * without them, so a connector added to the registry is covered without a
 * mapping from integration to connector type here.
 */
export async function checkConnectorSettings(name: IntegrationName, settings: unknown, options: CheckOptions): Promise<ConnectorCheck> {
  const raw = settings !== null && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {};
  const secrets = await Promise.all(
    secretRefsOf(name, raw).map(async ({ field, ref }) => ({ field, ref, problem: await options.secretProblem(ref) })),
  );

  const valid = validateIntegrationSettings(name, settings);
  if (!valid.ok) return { ok: false, issues: valid.issues, connectors: [], secrets };

  const withSettings = { integrations: { [name]: valid.settings } } as ConnectorSections;
  const without = { integrations: {} } as ConnectorSections;
  const connectors: ConnectorCheck['connectors'] = [];
  for (const connector of options.connectors) {
    const [health, baseline] = await Promise.all([
      connector.health(withSettings, options.deploymentEnv),
      connector.health(without, options.deploymentEnv),
    ]);
    if (health.status !== baseline.status || health.source !== baseline.source) {
      connectors.push({ type: connector.type, status: health.status });
    }
  }
  return { ok: secrets.every((s) => s.problem === null), issues: [], connectors, secrets };
}

/** Rejects with a timeout error after `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CheckTimeoutError(ms)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export class CheckTimeoutError extends Error {
  constructor(ms: number) {
    super(`The test didn't finish within ${ms / 1000}s`);
    this.name = 'CheckTimeoutError';
  }
}

/** Tests one admin may start per minute. Each resolves secrets, so it isn't free. */
export const CHECKS_PER_MINUTE = 10;
const WINDOW_MS = 60_000;

/**
 * A per-admin sliding window, kept in memory: per process, so a deployment
 * with N replicas allows up to N times as many. Enough to stop a stuck button
 * or a script hammering the secrets store; not a security boundary.
 */
export function createCheckLimiter(limit = CHECKS_PER_MINUTE) {
  const recent = new Map<string, number[]>();
  return (email: string, now = Date.now()): boolean => {
    const times = (recent.get(email) ?? []).filter((t) => now - t < WINDOW_MS);
    if (times.length >= limit) {
      recent.set(email, times);
      return false;
    }
    times.push(now);
    recent.set(email, times);
    return true;
  };
}
