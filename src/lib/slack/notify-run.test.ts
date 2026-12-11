import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveBranding } from '@/lib/org-config/branding';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

// The "notify me when done" DM links back to the app under the org's product name.

const postMessage = vi.hoisted(() => vi.fn());
const otherOrgPost = vi.hoisted(() => vi.fn());
const OTHER_ORG = '00000000-0000-0000-0000-0000000000b2';
const NO_SLACK_ORG = '00000000-0000-0000-0000-0000000000c3';
const NO_SLACK_USER_ORG = '00000000-0000-0000-0000-0000000000d4';
// Each org's own Slack app; an org without one has none.
const getSlackClient = vi.hoisted(() =>
  vi.fn(async (orgId: string) => {
    const { SINGLE_ORG_ID } = await import('@/lib/db/schema');
    if (orgId === SINGLE_ORG_ID) return { postMessage, getSlackUserIdByEmail: async () => 'U123' };
    if (orgId === '00000000-0000-0000-0000-0000000000b2') return { postMessage: otherOrgPost, getSlackUserIdByEmail: async () => 'U456' };
    if (orgId === '00000000-0000-0000-0000-0000000000d4') return { postMessage, getSlackUserIdByEmail: async () => null };
    return null;
  }),
);
const selects = vi.hoisted(() => [] as unknown[][]);
const claimed = vi.hoisted(() => [] as unknown[]);

vi.mock('@/lib/db', () => ({
  db: {
    update: () => ({ set: () => ({ where: () => ({ returning: async () => claimed }) }) }),
    select: () => ({ from: () => ({ where: async () => selects.shift() ?? [] }) }),
  },
}));
vi.mock('./credentials', () => ({ getSlackClient }));
vi.mock('@/lib/agent/provider-config', () => ({ buildAnthropicClient: vi.fn(), resolveModelId: vi.fn(), thinkingOffFor: vi.fn() }));
vi.mock('@/lib/db/usage-recorder', () => ({ recordClaudeCall: vi.fn() }));
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://insights.acme.com' }));
let productName = 'Acme Insights';
vi.mock('@/lib/org-config/get-branding', () => ({
  getBranding: async () => resolveBranding(parseOrgConfigFiles({ orgYaml: `branding: { productName: ${JSON.stringify(productName)} }` })),
}));

const { notifyRunComplete } = await import('./notify-run');

describe('notifyRunComplete', () => {
  beforeEach(() => {
    postMessage.mockReset();
    otherOrgPost.mockReset();
    getSlackClient.mockClear();
    // A failed run: the DM skips the LLM summary.
    claimed.splice(0, claimed.length, {
      id: 'run-1',
      orgId: SINGLE_ORG_ID,
      sessionId: 'sess-1',
      userId: 'user-1',
      status: 'failed',
      error: 'boom',
      startedAt: new Date('2026-10-30T10:00:00Z'),
      completedAt: new Date('2026-10-30T10:01:05Z'),
      dashboardId: null,
      workflowId: null,
      paperId: null,
    });
    selects.splice(0, selects.length, [{ email: 'a@acme.com' }], [{ title: 'Weekly revenue' }]);
  });

  it("links back under the org's product name", async () => {
    await notifyRunComplete('run-1');

    expect(postMessage).toHaveBeenCalledTimes(1);
    const { blocks } = postMessage.mock.calls[0][0] as { blocks: { type: string; elements?: { text: string }[] }[] };
    const footer = blocks.find((b) => b.type === 'context');
    expect(footer?.elements?.[0].text).toBe('<https://insights.acme.com/chat/sess-1|Open in Acme Insights>');
  });

  it("links a paper's run to the paper, not to its chat", async () => {
    claimed[0] = { ...(claimed[0] as object), paperId: 'paper-1' };
    await notifyRunComplete('run-1');
    const { blocks } = postMessage.mock.calls[0][0] as { blocks: { type: string; elements?: { text: string }[] }[] };
    expect(blocks.find((b) => b.type === 'context')?.elements?.[0].text).toBe('<https://insights.acme.com/paper/paper-1|Open in Acme Insights>');
  });

  it("DMs through the run's org's own Slack app", async () => {
    claimed[0] = { ...(claimed[0] as object), orgId: OTHER_ORG };
    await notifyRunComplete('run-1');
    expect(getSlackClient).toHaveBeenCalledWith(OTHER_ORG);
    expect(otherOrgPost).toHaveBeenCalledWith(expect.objectContaining({ channel: 'U456' }));
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("never DMs through the deployment's Slack for an org without its own", async () => {
    claimed[0] = { ...(claimed[0] as object), orgId: NO_SLACK_ORG };
    await notifyRunComplete('run-1');
    expect(getSlackClient).toHaveBeenCalledWith(NO_SLACK_ORG);
    expect(postMessage).not.toHaveBeenCalled();
    expect(otherOrgPost).not.toHaveBeenCalled();
  });

  it('logs a missing Slack user by profile id and redacted email', async () => {
    claimed[0] = { ...(claimed[0] as object), orgId: NO_SLACK_USER_ORG };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await notifyRunComplete('run-1');
      expect(warn).toHaveBeenCalledWith('[notify-run] no Slack user for profile', 'user-1', 'a***@acme.com');
      expect(JSON.stringify(warn.mock.calls)).not.toContain('a@acme.com');
    } finally {
      warn.mockRestore();
    }
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('escapes the product name, so it cannot break the link or ping a channel', async () => {
    productName = 'Acme <!channel> & co>';
    try {
      await notifyRunComplete('run-1');
    } finally {
      productName = 'Acme Insights';
    }
    const { blocks } = postMessage.mock.calls[0][0] as { blocks: { type: string; elements?: { text: string }[] }[] };
    const footer = blocks.find((b) => b.type === 'context');
    expect(footer?.elements?.[0].text).toBe('<https://insights.acme.com/chat/sess-1|Open in Acme &lt;!channel&gt; &amp; co&gt;>');
  });
});
