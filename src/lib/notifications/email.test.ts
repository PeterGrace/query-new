import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Emailing new notifications to the people who turned email on, over a mocked DB and sender. */

let rows: unknown[] = [];
function chain(): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(rows);
      return () => proxy;
    },
  });
  return proxy;
}
vi.mock('@/lib/db', () => ({ db: { select: () => chain() } }));
const configured = vi.hoisted(() => ({ value: true }));
vi.mock('@/lib/email/settings', () => ({ getEmailStatus: async () => ({ configured: configured.value }) }));
const sendEmail = vi.hoisted(() => vi.fn(async () => ({ id: 'm1' })));
vi.mock('@/lib/email/send', () => ({ sendEmail, sendErrorCode: () => 'ECONN' }));
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://app.example' }));
const orgMemberCondition = vi.hoisted(() => vi.fn(async () => ({})));
const orgMembershipRowCondition = vi.hoisted(() => vi.fn(() => ({})));
vi.mock('@/lib/orgs/membership', () => ({ orgMemberCondition, orgMembershipRowCondition }));
vi.mock('@/lib/db/schema', async (orig) => ({ ...(await orig<object>()), SINGLE_ORG_ID: 'deployment-org' }));

const { emailNotifications } = await import('./email');

const ORG = 'org-1';
const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'n1',
  title: 'Threshold Alert: ARR',
  body: 'Actual value: 3',
  link: null,
  scheduledQueryId: 'q1',
  email: 'sam@acme.com',
  ...overrides,
});

beforeEach(() => {
  rows = [];
  configured.value = true;
  sendEmail.mockClear();
  orgMemberCondition.mockClear();
  orgMembershipRowCondition.mockClear();
});

describe('emailNotifications', () => {
  it('emails an opted-in recipient, linking to the page the notification opens', async () => {
    rows = [row()];
    await emailNotifications(ORG, ['n1']);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [orgId, to, template] = sendEmail.mock.calls[0] as unknown as [string, string, (b: { productName: string; logoUrl: null }) => { subject: string; text: string }];
    expect([orgId, to]).toEqual([ORG, 'sam@acme.com']);
    const email = template({ productName: 'Query', logoUrl: null });
    expect(email.subject).toBe('Threshold Alert: ARR');
    expect(email.text).toContain('https://app.example/settings/scheduled-queries?history=q1');
  });

  it('sends nothing without an opted-in recipient or without a sender', async () => {
    await emailNotifications(ORG, ['n1']);
    rows = [row()];
    configured.value = false;
    await emailNotifications(ORG, ['n1']);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("limits another org's recipients to its membership rows, without reading the deployment's sign-in policy", async () => {
    rows = [row()];
    orgMemberCondition.mockRejectedValue(new Error('policy unreadable'));
    try {
      await emailNotifications(ORG, ['n1']);
      expect(orgMembershipRowCondition).toHaveBeenCalled();
      expect(orgMemberCondition).not.toHaveBeenCalled();
      expect(sendEmail).toHaveBeenCalledTimes(1);
    } finally {
      orgMemberCondition.mockReset();
      orgMemberCondition.mockResolvedValue({});
    }
  });

  it("checks the deployment org's members against its sign-in policy, and sends nothing when that can't be read", async () => {
    rows = [row()];
    orgMemberCondition.mockRejectedValueOnce(new Error('policy unreadable'));
    await expect(emailNotifications('deployment-org', ['n1'])).resolves.toBeUndefined();
    expect(orgMemberCondition).toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('keeps going past a failed send and never throws', async () => {
    rows = [row(), row({ id: 'n2', email: 'kim@acme.com' })];
    sendEmail.mockRejectedValueOnce(new Error('refused'));
    await expect(emailNotifications(ORG, ['n1', 'n2'])).resolves.toBeUndefined();
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });
});
