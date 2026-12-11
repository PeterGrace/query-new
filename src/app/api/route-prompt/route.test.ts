import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getAuthenticatedUser, resolveOrgId, checkOrgRunLimits, create, recordClaudeCall } = vi.hoisted(() => ({
  getAuthenticatedUser: vi.fn(),
  resolveOrgId: vi.fn(),
  checkOrgRunLimits: vi.fn(),
  create: vi.fn(),
  recordClaudeCall: vi.fn(),
}));

vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId }));
vi.mock('@/lib/agent/org-run-limits', () => ({ checkOrgRunLimits }));
vi.mock('@/lib/db/usage-recorder', () => ({ recordClaudeCall }));
vi.mock('@/lib/agent/provider-config', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/agent/provider-config')>(),
  getLlmProviderConfig: vi.fn(async () => ({
    orgId: 'org-a',
    provider: 'anthropic',
    apiKey: 'dummy-key',
    fastModel: 'claude-haiku-4-5',
    models: [],
  })),
  buildAnthropicClient: vi.fn(async () => ({ messages: { create } })),
}));
// Pass-through spy: the admission suite exercises the real classifier, the
// failure suite stubs individual results.
vi.mock('@/lib/agent/route-classifier', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/agent/route-classifier')>();
  return { ...actual, classifyPrompt: vi.fn(actual.classifyPrompt) };
});

const { classifyPrompt } = await import('@/lib/agent/route-classifier');
const { POST } = await import('./route');

function request(prompt = 'show revenue by month') {
  return new NextRequest('http://localhost/api/route-prompt', {
    method: 'POST',
    body: JSON.stringify({ prompt }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  getAuthenticatedUser.mockResolvedValue({ id: 'u1' });
  resolveOrgId.mockResolvedValue('org-a');
  checkOrgRunLimits.mockResolvedValue(null);
  recordClaudeCall.mockResolvedValue(undefined);
  create.mockResolvedValue({
    model: 'claude-haiku-4-5',
    content: [{ type: 'text', text: JSON.stringify({ mode: 'dashboard', title: 'Revenue', reason: 'Monthly revenue trend.' }) }],
    usage: { input_tokens: 10, output_tokens: 5 },
    stop_reason: 'end_turn',
  });
});

describe('POST /api/route-prompt admission', () => {
  it.each(['dailyLlmTokens', 'monthlyLlmTokens'])('skips the classifier when %s is exhausted', async (refused) => {
    checkOrgRunLimits.mockResolvedValue({ refused, message: 'Budget used.' });

    const response = await POST(request());

    expect(create).not.toHaveBeenCalled();
    expect(recordClaudeCall).not.toHaveBeenCalled();
    expect(checkOrgRunLimits).toHaveBeenCalledExactlyOnceWith('org-a', ['dailyLlmTokens', 'monthlyLlmTokens']);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      mode: 'chat',
      debug: { reason: 'budget — skipped classifier: Budget used.', model: null, latencyMs: 0, usage: null, stopReason: null, truncated: false },
    });
  });

  it('classifies and attributes usage when the org is admitted', async () => {
    const response = await POST(request());

    expect(checkOrgRunLimits).toHaveBeenCalledExactlyOnceWith('org-a', ['dailyLlmTokens', 'monthlyLlmTokens']);
    expect(create).toHaveBeenCalledOnce();
    expect(recordClaudeCall).toHaveBeenCalledExactlyOnceWith({
      userId: 'u1', runId: null, orgId: 'org-a', source: 'route_prompt',
      model: 'claude-haiku-4-5', usage: { input_tokens: 10, output_tokens: 5 },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ mode: 'dashboard', title: 'Revenue' });
  });

  it('does not classify or check budgets without authentication', async () => {
    getAuthenticatedUser.mockResolvedValue(null);

    expect((await POST(request())).status).toBe(401);
    expect(checkOrgRunLimits).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps the empty-prompt fallback without checking budgets', async () => {
    const response = await POST(request('   '));

    expect(await response.json()).toMatchObject({ mode: 'chat', debug: { reason: 'empty prompt — skipped classifier' } });
    expect(checkOrgRunLimits).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('route-prompt failure responses', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  async function route() {
    const res = await POST(request('revenue'));
    return res.json();
  }

  it.each(['request_error', 'unparseable', 'truncated', 'empty', 'not_configured'] as const)('does not expose %s details', async (failure) => {
    vi.mocked(classifyPrompt).mockResolvedValueOnce({ ok: false, failure, detail: 'private provider body and credentials', requestedModel: 'model', latencyMs: 1 });
    const body = await route();
    expect(body.mode).toBe('chat');
    expect(body.debug.reason).toBe('classifier unavailable — defaulted to chat');
    expect(JSON.stringify(body)).not.toContain('private provider');
  });

  it('does not expose unexpected exceptions', async () => {
    vi.mocked(classifyPrompt).mockRejectedValueOnce(new Error('private provider body and credentials'));
    const body = await route();
    expect(body.mode).toBe('chat');
    expect(body.debug.reason).toBe('classifier unavailable — defaulted to chat');
    expect(JSON.stringify(body)).not.toContain('private provider');
  });
});
