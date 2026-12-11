import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ConnectorSettings } from '../connectors/types';
import {
  executeGetStripeCoupon,
  executeListStripeCoupons,
  executeListStripeDiscounts,
  listStripeDiscountsSchema,
  STRIPE_API_VERSION,
} from './stripe';

// Requests go to the global fetch stubbed below, after the guard's lookup.
vi.mock('@/lib/net/pinned-fetch', () => import('@/lib/net/__fixtures__/pinned-fetch'));

// No org config stored: the tools read STRIPE_RESTRICTED_KEY.
const ENV: ConnectorSettings<'stripe'> = { source: 'env' };

type Handler = (url: URL) => unknown;

function stubFetch(handlers: Record<string, Handler>) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    const handler = handlers[url.pathname];
    if (!handler) return { ok: false, status: 404, statusText: 'Not Found', text: async () => `no handler for ${url.pathname}` };
    return { ok: true, status: 200, statusText: 'OK', json: async () => handler(url) };
  });
  vi.stubGlobal('fetch', fetchStub);
  return { calls };
}

const FOREVER = { id: 'PRO_FOREVER', name: 'Pro forever 20%', duration: 'forever', percent_off: 20, valid: true, created: 1_700_000_000 };
const ONCE = { id: 'FIRST_MONTH', duration: 'once', amount_off: 500, currency: 'usd' };
const REPEATING = { id: 'PRO_3MO', duration: 'repeating', duration_in_months: 3, percent_off: 50 };

const discount = (coupon: object, over: Record<string, unknown> = {}) => ({ id: 'di_1', coupon, start: 1_767_225_600, end: null, ...over });

function subscription(id: string, discounts: object[], over: Record<string, unknown> = {}) {
  return { id, customer: 'cus_1', status: 'active', discounts, items: { data: [{ price: { id: 'price_pro' } }] }, ...over };
}

beforeEach(() => {
  vi.stubEnv('STRIPE_RESTRICTED_KEY', 'rk_test_123');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the Stripe key', () => {
  it('refuses a secret key before any request', async () => {
    vi.stubEnv('STRIPE_RESTRICTED_KEY', 'sk_live_123');
    const { calls } = stubFetch({});
    await expect(executeGetStripeCoupon({ coupon: 'X' }, ENV)).rejects.toThrow(/restricted key/);
    expect(calls).toHaveLength(0);
  });

  it('sends only GETs, with the restricted key and the pinned API version', async () => {
    const { calls } = stubFetch({ '/v1/coupons/PRO_FOREVER': () => FOREVER });
    await executeGetStripeCoupon({ coupon: 'PRO_FOREVER' }, ENV);
    expect(calls[0].url.origin).toBe('https://api.stripe.com');
    expect(calls[0].init?.method).toBe('GET');
    expect(calls[0].init?.headers).toMatchObject({ Authorization: 'Bearer rk_test_123', 'Stripe-Version': STRIPE_API_VERSION });
  });
});

describe('executeListStripeCoupons', () => {
  it("says when each coupon's discount expires", async () => {
    stubFetch({ '/v1/coupons': () => ({ data: [FOREVER, ONCE, REPEATING], has_more: false }) });
    const result = await executeListStripeCoupons({}, ENV);
    expect(result.coupons.map((c) => [c.id, c.discount_expires])).toEqual([
      ['PRO_FOREVER', 'never'],
      ['FIRST_MONTH', 'after_one_invoice'],
      ['PRO_3MO', '3 months after it is applied'],
    ]);
    expect(result.coupons[0].created).toBe('2023-11-14T22:13:20.000Z');
  });

  it('pages with starting_after up to the limit', async () => {
    const { calls } = stubFetch({
      '/v1/coupons': (url) =>
        url.searchParams.get('starting_after') ? { data: [ONCE], has_more: true } : { data: [FOREVER], has_more: true },
    });
    const result = await executeListStripeCoupons({ limit: 2 }, ENV);
    expect(result.count).toBe(2);
    expect(result.has_more).toBe(true);
    expect(calls.map((c) => c.url.searchParams.get('starting_after'))).toEqual([null, 'PRO_FOREVER']);
    expect(calls.map((c) => c.url.searchParams.get('limit'))).toEqual(['2', '1']);
  });
});

describe('executeListStripeDiscounts', () => {
  it('tells a forever discount from a once one, though Stripe gives neither an end date', async () => {
    stubFetch({
      '/v1/subscriptions/sub_1': () =>
        subscription('sub_1', [discount(FOREVER), discount(ONCE, { id: 'di_2' }), discount(REPEATING, { id: 'di_3', end: 1_775_001_600 })]),
    });
    const result = await executeListStripeDiscounts({ subscription: 'sub_1' }, ENV);
    expect(result.discounts.map((d) => [d.coupon_id, d.end, d.expires])).toEqual([
      ['PRO_FOREVER', null, 'never'],
      ['FIRST_MONTH', null, 'after_one_invoice'],
      ['PRO_3MO', '2026-04-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z'],
    ]);
    expect(result.discounts[0]).toMatchObject({ applied_to: 'subscription', subscription: 'sub_1', customer: 'cus_1', price_ids: ['price_pro'] });
  });

  it("includes a customer's own discount with its subscriptions'", async () => {
    const { calls } = stubFetch({
      '/v1/customers': () => ({ data: [{ id: 'cus_1', discount: discount(REPEATING, { customer: 'cus_1', end: 1_775_001_600 }) }], has_more: false }),
      '/v1/subscriptions': () => ({ data: [subscription('sub_1', [discount(FOREVER)])], has_more: false }),
    });
    const result = await executeListStripeDiscounts({ customer_email: 'a@b.co' }, ENV);
    expect(result.discounts.map((d) => [d.applied_to, d.coupon_id])).toEqual([
      ['customer', 'PRO_3MO'],
      ['subscription', 'PRO_FOREVER'],
    ]);
    const subs = calls.find((c) => c.url.pathname === '/v1/subscriptions')!.url.searchParams;
    expect(subs.get('customer')).toBe('cus_1');
    expect(subs.getAll('expand[]')).toEqual(['data.discounts']);
  });

  it('filters a subscription scan to one coupon, and reports a scan cut short', async () => {
    let page = 0;
    stubFetch({
      '/v1/subscriptions': () => ({ data: [subscription(`sub_${++page}`, [discount(page === 1 ? FOREVER : ONCE)])], has_more: true }),
    });
    const result = await executeListStripeDiscounts({ coupon: 'PRO_FOREVER', status: 'active' }, ENV);
    expect(result.discounts.map((d) => d.subscription)).toEqual(['sub_1']);
    expect(result.complete).toBe(false);
    expect(result.truncation_note).toMatch(/partial/);
  });

  it('needs a filter', () => {
    expect(listStripeDiscountsSchema.safeParse({}).success).toBe(false);
    expect(listStripeDiscountsSchema.safeParse({ coupon: 'X' }).success).toBe(true);
  });

  it('surfaces Stripe errors with their status', async () => {
    stubFetch({});
    await expect(executeListStripeDiscounts({ subscription: 'sub_missing' }, ENV)).rejects.toMatchObject({ name: 'ToolApiError', status: 404 });
  });
});
