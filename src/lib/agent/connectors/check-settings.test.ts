import { describe, expect, it, vi } from 'vitest';
import { checkConnectorSettings, CheckTimeoutError, createCheckLimiter, withTimeout } from './check-settings';
import { CONNECTORS } from './registry';
import type { Connector } from './types';

const resolves = async () => null;

describe('checkConnectorSettings', () => {
  it('reports the connectors the settings drive, through the real registry', async () => {
    const check = await checkConnectorSettings(
      'linear',
      { apiKeyRef: 'secret:LINEAR', enableDataRequests: true, requestTeamKey: 'DAT', requestLabel: 'query-new' },
      { connectors: CONNECTORS, secretProblem: resolves, deploymentEnv: true },
    );
    expect(check).toEqual({
      ok: true,
      issues: [],
      connectors: [
        { type: 'linear', status: 'ok' },
        { type: 'data-requests', status: 'ok' },
      ],
      secrets: [{ field: 'apiKeyRef', ref: 'secret:LINEAR', problem: null }],
    });
  });

  it('reports a disabled connector as off', async () => {
    const check = await checkConnectorSettings('sentry', { enabled: false }, { connectors: CONNECTORS, secretProblem: resolves, deploymentEnv: true });
    expect(check).toMatchObject({ ok: true, connectors: [{ type: 'sentry', status: 'disabled' }], secrets: [] });
  });

  it('fails on a secret that does not resolve, naming the reference only', async () => {
    const secretProblem = vi.fn(async (ref: string) => (ref === 'secret:MISSING' ? 'no org secret named "MISSING"' : null));
    const check = await checkConnectorSettings('sentry', { tokenRef: 'secret:MISSING', orgSlug: 'acme' }, { connectors: CONNECTORS, secretProblem, deploymentEnv: true });
    expect(check.ok).toBe(false);
    expect(check.secrets).toEqual([{ field: 'tokenRef', ref: 'secret:MISSING', problem: 'no org secret named "MISSING"' }]);
    expect(secretProblem).toHaveBeenCalledWith('secret:MISSING');
  });

  it('fails invalid settings without running health(), and never echoes an inline secret', async () => {
    const health = vi.fn();
    const connector = { type: 'sentry', health } as unknown as Connector;
    const secretProblem = vi.fn(resolves);
    const pasted = 'sntrys_pasted_value';
    const check = await checkConnectorSettings('sentry', { tokenRef: pasted, orgSlug: 'acme' }, { connectors: [connector], secretProblem, deploymentEnv: true });
    expect(check).toMatchObject({ ok: false, connectors: [], secrets: [] });
    expect(check.issues.map((i) => i.path)).toEqual(['tokenRef']);
    expect(health).not.toHaveBeenCalled();
    // A pasted value is not a reference: it is never sent to the resolver.
    expect(secretProblem).not.toHaveBeenCalled();
    expect(JSON.stringify(check)).not.toContain(pasted);
  });

  it('runs health() over a config holding only the submitted settings', async () => {
    const health = vi.fn(async () => ({ status: 'ok' as const, source: 'builtin' as const }));
    await checkConnectorSettings('front', { tokenRef: 'secret:FRONT', inboxIds: ['inb_1'] }, { connectors: [{ type: 'front', health } as unknown as Connector], secretProblem: resolves, deploymentEnv: true });
    expect(health.mock.calls).toEqual([
      [{ integrations: { front: { enabled: true, tokenRef: 'secret:FRONT', inboxIds: ['inb_1'] } } }, true],
      [{ integrations: {} }, true],
    ]);
  });

  it('reports no connector for an integration no connector reads', async () => {
    const check = await checkConnectorSettings('slack', { botTokenRef: 'secret:A', signingSecretRef: 'secret:B' }, { connectors: CONNECTORS, secretProblem: resolves, deploymentEnv: true });
    expect(check).toMatchObject({ ok: true, connectors: [] });
  });
});

describe('withTimeout', () => {
  it('passes a result through, and rejects with CheckTimeoutError once the time is up', async () => {
    await expect(withTimeout(Promise.resolve(1), 50)).resolves.toBe(1);
    vi.useFakeTimers();
    try {
      const pending = withTimeout(new Promise(() => {}), 10_000);
      const assertion = expect(pending).rejects.toBeInstanceOf(CheckTimeoutError);
      await vi.advanceTimersByTimeAsync(10_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('createCheckLimiter', () => {
  it('allows the limit per admin per minute, then again once the window passes', () => {
    const allow = createCheckLimiter(2);
    expect(allow('a@acme.com', 0)).toBe(true);
    expect(allow('a@acme.com', 1)).toBe(true);
    expect(allow('a@acme.com', 2)).toBe(false);
    expect(allow('b@acme.com', 2)).toBe(true);
    expect(allow('a@acme.com', 60_000)).toBe(true);
    expect(allow('a@acme.com', 60_001)).toBe(true);
    expect(allow('a@acme.com', 60_002)).toBe(false);
  });
});
