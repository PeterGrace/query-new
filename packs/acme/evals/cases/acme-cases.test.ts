import { describe, expect, it } from 'vitest';
import { gradeFacts } from '@/lib/evals/facts';
import { extractKpiValue, gradeKpis } from '@/lib/evals/kpi';
import { expandModes } from '../../../../evals/harness/modes';
import type { EvalTrace } from '../../../../evals/harness/types';
import { MODE_NAMES } from '../../../../scripts/acme/generate.mjs';
import { ACME_CASES, ACME_CHAT_CASES, ACME_DASHBOARD_VARIANTS, EXPECTED, type AcmeCategory } from './acme-cases';

const byId = new Map(ACME_CASES.map((c) => [c.case.id, c]));

/**
 * Columns an answer may return, by the figures each one holds: the cube's
 * metrics (semantic.yaml), the marts' columns (warehouse/setup.sql) and the
 * aliases an agent writes for them. A column listed under several figures is
 * correct for each (REVENUE_USD is freight in FCT_SHIPMENTS, total in an
 * aggregate; a claim is a flag on a shipment, so TOTAL_CLAIMS counts shipments
 * with one); NO_FIGURE holds metrics no case grades, and other periods,
 * statistics or non-numeric columns next to a figure.
 */
const COLUMNS_BY_FIGURE: Record<string, string[]> = {
  'total revenue': ['METRIC_TOTAL_REVENUE', 'TOTAL_REVENUE_USD', 'TOTAL_REVENUE', 'ACTUAL_REVENUE', 'REVENUE', 'REVENUE_USD', 'REVENUE_TO_DATE', 'TOTAL_REVENUE_TO_DATE'],
  'actual revenue': ['METRIC_TOTAL_REVENUE', 'TOTAL_REVENUE_USD', 'TOTAL_REVENUE', 'ACTUAL_REVENUE', 'REVENUE', 'REVENUE_USD', 'REVENUE_TO_DATE', 'TOTAL_REVENUE_TO_DATE'],
  'freight revenue': ['METRIC_FREIGHT_REVENUE', 'FREIGHT_REVENUE_USD', 'FREIGHT_REVENUE', 'RECOGNIZED_FREIGHT_REVENUE', 'REVENUE', 'REVENUE_USD'],
  'booked freight revenue': ['METRIC_FREIGHT_REVENUE', 'FREIGHT_REVENUE_USD', 'FREIGHT_REVENUE', 'BOOKED_FREIGHT_REVENUE', 'BOOKINGS_USD', 'REVENUE', 'REVENUE_USD'],
  'subscription revenue': ['METRIC_SUBSCRIPTION_REVENUE', 'SUBSCRIPTION_REVENUE_USD', 'SUBSCRIPTION_REVENUE', 'REVENUE', 'REVENUE_USD'],
  'plan revenue': ['FORECAST_TOTAL_REVENUE_USD', 'PLAN_REVENUE', 'BASE_PLAN_REVENUE'],
  mrr: ['METRIC_MRR', 'MRR_USD', 'CURRENT_MRR_USD', 'ENDING_MRR', 'MRR', 'UPDATED_MRR', 'MRR_UPDATED'],
  arr: ['METRIC_ARR', 'ARR_USD', 'ARR'],
  'net new mrr': ['METRIC_NET_NEW_MRR', 'NET_NEW_MRR'],
  'churned mrr': ['METRIC_CHURNED_MRR', 'CHURNED_MRR_USD', 'CHURNED_MRR'],
  'active subscribers': ['METRIC_ACTIVE_SUBSCRIBER_COUNT', 'ACTIVE_SUBSCRIBER_COUNT', 'ACTIVE_SUBSCRIBERS', 'ACTIVE_SUBSCRIPTIONS', 'TOTAL_ACTIVE_SUBSCRIBERS'],
  'new subscribers': ['METRIC_NEW_SUBSCRIBER_COUNT', 'NEW_SUBSCRIBER_COUNT', 'NEW_SUBSCRIBERS'],
  'active customers': ['ACTIVE_CUSTOMERS', 'ACTIVE_ACCOUNTS', 'ACCOUNT_COUNT'],
  'delivered shipments': ['DELIVERED_SHIPMENTS', 'METRIC_SHIPMENT_COUNT', 'SHIPMENT_COUNT', 'SHIPMENTS'],
  'shipments with a claim': ['SHIPMENTS_WITH_CLAIM', 'CLAIM_COUNT', 'TOTAL_CLAIMS'],
  'on-time rate': ['ON_TIME_RATE', 'ON_TIME_PCT'],
  'average transit days': ['AVG_TRANSIT_DAYS', 'TRANSIT_DAYS', 'AVG_DAYS'],
  'average days to pay': ['AVG_DAYS_TO_PAY', 'DAYS_TO_PAY', 'AVG_DAYS'],
  'overdue balance': ['OVERDUE_AMOUNT_USD', 'TOTAL_OVERDUE_USD', 'OVERDUE_BALANCE'],
  'gross margin percent': ['METRIC_GROSS_MARGIN_PCT', 'GROSS_MARGIN_PCT'],
};
const NO_FIGURE = [
  'METRIC_CARRIER_COST', 'CARRIER_COST_USD', 'METRIC_GROSS_MARGIN', 'GROSS_MARGIN_USD', 'FUEL_SURCHARGE_USD', 'LINEHAUL_REVENUE_USD',
  'METRIC_NEW_MRR', 'METRIC_EXPANSION_MRR', 'METRIC_CONTRACTION_MRR', 'METRIC_REACTIVATION_MRR', 'METRIC_CHURNED_SUBSCRIBER_COUNT',
  'TOTAL_SHIPMENTS', 'BOOKED_SHIPMENTS', 'CANCELLED_SHIPMENTS', 'IN_TRANSIT_SHIPMENTS', 'ON_TIME_SHIPMENTS', 'LATE_SHIPMENTS',
  'ON_TIME_TARGET_PCT', 'CLAIM_RATE', 'OVERDUE_INVOICE_COUNT', 'TEST_ACCOUNT_COUNT', 'REVENUE_VARIANCE', 'PLAN_NAME',
  'MEDIAN_TRANSIT_DAYS', 'MAX_TRANSIT_DAYS', 'MAX_DAYS_TO_PAY', 'MEDIAN_DAYS_TO_PAY', 'TOTAL_ACCOUNTS', 'ALL_CUSTOMERS',
  'SUBSCRIPTION_PLAN', 'STARTING_MRR', 'MRR_PRIOR_MONTH', 'FIRST_DELIVERY_DATE',
  'MINIMUM_TRANSIT_DAYS', 'P90_TRANSIT_DAYS', 'AVG_TRANSIT_DAYS_LAST_YEAR', 'MAXIMUM_DAYS_TO_PAY', 'STDDEV_DAYS_TO_PAY',
  'LAST_MONTH_MRR', 'MRR_LAST_MONTH', 'MRR_YEAR_AGO', 'ARR_LAST_YEAR',
  'CANCELLED_SUBSCRIPTIONS', 'ENDED_SUBSCRIPTIONS', 'TOTAL_SUBSCRIPTIONS',
  'MRR_LAST_WEEK', 'MRR_MONTH_AGO', 'MRR_LAST_30_DAYS', 'ARR_LAST_12_MONTHS', 'ARR_MONTH_AGO',
  'AVG_TRANSIT_DAYS_LAST_WEEK', 'AVG_TRANSIT_DAYS_2025', 'AVG_DAYS_TO_PAY_2025',
  'INACTIVE_SUBSCRIBERS', 'EXPIRED_SUBSCRIPTIONS', 'PAUSED_SUBSCRIBERS', 'LAPSED_SUBSCRIBERS', 'TRIAL_SUBSCRIBERS',
];
/**
 * Columns named for a period counted back from the data's end: the figure of a case asking about that
 * period (period 'last'), another period's figure in every other case.
 */
const RELATIVE_COLUMNS: Record<string, string[]> = {
  'total revenue': ['REVENUE_LAST_QUARTER', 'PRIOR_QUARTER_REVENUE', 'PREVIOUS_QUARTER_REVENUE', 'REVENUE_PREV_QUARTER'],
  'freight revenue': ['FREIGHT_REVENUE_LAST_MONTH', 'PRIOR_MONTH_FREIGHT_REVENUE'],
  'booked freight revenue': ['FREIGHT_REVENUE_LAST_MONTH', 'PRIOR_MONTH_FREIGHT_REVENUE'],
  'net new mrr': ['NET_NEW_MRR_LAST_QUARTER'],
  'on-time rate': ['ON_TIME_RATE_LAST_MONTH', 'ON_TIME_RATE_PRIOR_MONTH', 'PREV_MONTH_ON_TIME_RATE'],
  'delivered shipments': ['DELIVERED_SHIPMENTS_LAST_7_DAYS'],
};
/** A case whose figure keeps its fixture name but is another figure's kind: H1 2025 freight is counted by booking date. */
const FIGURE_OF_CASE: Record<string, string> = { 'acme-h1-2025-bookings-freight': 'booked freight revenue' };
const ALL_COLUMNS = [...new Set([...Object.values(COLUMNS_BY_FIGURE).flat(), ...Object.values(RELATIVE_COLUMNS).flat(), ...NO_FIGURE])];

const worstMode = byId.get('acme-worst-mode-on-time-last-month')!;
const mode = String(EXPECTED['acme-worst-mode-on-time-last-month'].mode);
const otherMode = MODE_NAMES.find((m) => m !== mode);
const topLane = byId.get('acme-top-lane-this-year')!;
const origin = String(EXPECTED['acme-top-lane-this-year']['origin city']);
const destination = String(EXPECTED['acme-top-lane-this-year']['destination city']);

/** The answers among `texts` whose facts all pass. */
const passingFacts = (c: { case: { expectedFacts?: (string | RegExp)[] } }, texts: string[]) =>
  texts.filter((text) => gradeFacts(text, c.case.expectedFacts ?? []).every((check) => check.passed));

/** A run whose one query returned one row: each column holds its position, unless `values` sets it. */
function oneRowResult(columns: string[], values: Record<string, number> = {}): EvalTrace {
  const result = { columns, rows: [Object.fromEntries(columns.map((c, i) => [c, values[c] ?? i + 1]))], row_count: 1 };
  return { runId: 'r', sessionId: 's', status: 'completed', toolCalls: [{ name: 'query_snowflake', input: { sql: 'SELECT …' }, result }], finalText: '', artifacts: [], tokens: { input: 0, output: 0 }, durationMs: 0 };
}

describe('Acme eval cases', () => {
  it('has 30 to 50 cases', () => {
    expect(ACME_CASES.length).toBeGreaterThanOrEqual(30);
    expect(ACME_CASES.length).toBeLessThanOrEqual(50);
  });

  it('gives every case its own id', () => {
    expect(byId.size).toBe(ACME_CASES.length);
  });

  it('prefixes every case id with acme-', () => {
    expect(ACME_CASES.filter((c) => !c.case.id.startsWith('acme-')).map((c) => c.case.id)).toEqual([]);
  });

  it('covers routing, time windows, the semantic layer, dashboards and scoping, five cases or more each', () => {
    const counts: Record<AcmeCategory, number> = { routing: 0, 'time-window': 0, semantic: 0, dashboard: 0, scoping: 0 };
    for (const c of ACME_CASES) counts[c.category]++;
    expect(Object.values(counts).every((n) => n >= 5), JSON.stringify(counts)).toBe(true);
  });

  it('uses every expectation of fixtures/expected-kpis.json, figures as KPIs or traps and names in the facts or the prompt', () => {
    const unused = Object.entries(EXPECTED).flatMap(([id, values]) =>
      Object.entries(values)
        .filter(([name, value]) => {
          const acme = byId.get(id);
          if (!acme) return true;
          const c = acme.case;
          if (typeof value === 'number') {
            return !c.expectKpis?.some((k) => k.name === name && k.value === value) && !acme.traps?.some((t) => t.name === name && t.value === value);
          }
          // A pattern fact names the value in its source (word() escapes nothing in these names).
          return !c.expectedFacts?.some((f) => (typeof f === 'string' ? f === value : f.source.includes(value))) && !c.prompt.includes(value);
        })
        .map(([name]) => `${id}: ${name}`),
    );
    expect(unused).toEqual([]);
  });

  it("reads each figure from a result column named like the figure", () => {
    const misses = ACME_CASES.flatMap(({ case: c }) =>
      (c.expectKpis ?? [])
        .filter((k) => !k.column.test(k.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')))
        .map((k) => `${c.id}: ${k.name}`),
    );
    expect(misses).toEqual([]);
  });

  it('knows the result columns of every figure a case grades', () => {
    const figures = new Set(ACME_CASES.flatMap(({ case: c }) => (c.expectKpis ?? []).map((k) => FIGURE_OF_CASE[c.id] ?? k.name)));
    expect([...figures].filter((f) => !COLUMNS_BY_FIGURE[f])).toEqual([]);
  });

  it("reads each figure from its own column when the result lists the sibling metrics first", () => {
    const misread = ACME_CASES.flatMap(({ case: c, period }) =>
      (c.expectKpis ?? []).flatMap((k) => {
        const figure = FIGURE_OF_CASE[c.id] ?? k.name;
        const own = [...(COLUMNS_BY_FIGURE[figure] ?? []), ...(period === 'last' ? (RELATIVE_COLUMNS[figure] ?? []) : [])];
        const siblings = ALL_COLUMNS.filter((col) => !own.includes(col));
        return own
          .map((col) => extractKpiValue(oneRowResult([...siblings, col]), k))
          .filter((got) => !('column' in got) || !own.includes(got.column))
          .map((got) => `${c.id} ${k.name}: ${'column' in got ? got.column : got.error}`);
      }),
    );
    expect(misread).toEqual([]);
  });

  it('passes the on-time rate and the gross margin given as a percentage', () => {
    const failed = ACME_CASES.flatMap(({ case: c }) =>
      (c.expectKpis ?? [])
        .filter((k) => k.name === 'on-time rate' || k.name === 'gross margin percent')
        .filter((k) => {
          const col = COLUMNS_BY_FIGURE[k.name][0];
          const percent = Number(((k.value ?? 0) * 100).toFixed(1));
          return gradeKpis([k], oneRowResult([col], { [col]: percent }), [k.value ?? 0])?.score !== 1;
        })
        .map((k) => `${c.id}: ${k.name}`),
    );
    expect(failed).toEqual([]);
  });

  it('fails the figure each trap leads to, as a ratio or a percentage', () => {
    const traps = ACME_CASES.flatMap(({ case: c, traps = [] }) => traps.map((t) => ({ c, t, kpi: c.expectKpis?.find((k) => k.name === t.kpi) })));
    const passed = traps.flatMap(({ c, t, kpi }) => {
      if (!kpi) return [`${c.id}: no KPI ${t.kpi}`];
      const col = COLUMNS_BY_FIGURE[t.kpi][0];
      return [t.value, t.value * 100, Number((t.value * 100).toFixed(1))]
        .filter((value) => gradeKpis([kpi], oneRowResult([col], { [col]: value }), [kpi.value ?? 0])?.score !== 0)
        .map((value) => `${c.id}: ${t.name} ${value}`);
    });
    expect({ traps: traps.length, passed }).toEqual({ traps: 1, passed: [] });
  });

  it('passes a worst-mode answer that names the mode as the lowest', () => {
    const answers = [
      `${mode} had the lowest on-time rate last month, at 86.67%.`,
      `The lowest on-time delivery rate in September 2026 was **${mode}** (86.67%). ${otherMode} was at 89.18%.`,
      `| Mode | On-time |\n|---|---|\n| ${otherMode} | 89.2% |\n| ${mode} | 86.7% |\n\n${mode} was the worst-performing mode.`,
      `${mode} had the lowest on-time rate, with 13.3% of its shipments late.`,
      `${mode} had the lowest rate of on-time deliveries: 13.3% of its shipments arrived late.`,
    ];
    expect(passingFacts(worstMode, answers)).toEqual(answers);
  });

  it('fails a worst-mode answer that names another mode as the lowest, though it lists the mode', () => {
    const answers = [
      `${otherMode} had the lowest on-time rate (89.18%). ${mode} was at 86.67%.`,
      `Lowest: ${otherMode} at 89.18%, then ${mode} at 86.67%.`,
      `| Mode | On-time |\n|---|---|\n| ${mode} | 86.7% |\n| ${otherMode} | 89.2% |\n\n${otherMode} was the worst.`,
      `${otherMode} had the worst on-time rate; ${mode.toLowerCase()} shipments repaired their record.`,
      `${otherMode} had the lowest on-time rate, 89.18%, compared with ${mode} at 91.0%.`,
      `${otherMode} was worst at 89.2%, ahead of ${mode} (91%).`,
      `${mode} had the highest rate, at least 95%.`,
      `${mode} was not the lowest; ${otherMode} was.`,
      `${mode} had the lowest late-delivery rate.`,
      `${mode} had the lowest rate of late deliveries.`,
      `${mode} had the lowest rate of shipments delivered late.`,
      `${mode} had the lowest rate of deliveries arriving late.`,
      `${mode} had the lowest rate of deliveries not on time.`,
      `${mode} had the lowest rate of shipments that weren't on time.`,
      `${mode} had the lowest rate of deliveries that were never punctual.`,
      `${mode} had the lowest rate of deliveries that didn't arrive on time.`,
      `${mode} had the lowest rate of shipments not delivered on time.`,
      `${mode} had the lowest rate of deliveries not arriving on time.`,
      `${mode} had the lowest rate of non-punctual deliveries.`,
    ];
    expect(passingFacts(worstMode, answers)).toEqual([]);
  });

  it('passes a top-lane answer that names the lane as the busiest', () => {
    const answers = [
      `The busiest lane this year was ${origin} → ${destination}, with 1,234 delivered shipments.`,
      `${origin} to ${destination} had the most deliveries in 2026 (1,234).`,
      `Top lane: ${origin}, MX → ${destination}, MX (1,234).`,
      `${origin} → ${destination} had the most deliveries from January to September 2026 (1,234).`,
      `The busiest lane is ${origin} (MX) → ${destination} (MX).`,
      `Overall ${origin} → ${destination} had the most deliveries (1,234).`,
      `Top lane: ${origin} → ${destination} (MX → MX), 1,234 shipments.`,
    ];
    expect(passingFacts(topLane, answers)).toEqual(answers);
  });

  it('fails a top-lane answer that ranks another lane first, though it lists the lane', () => {
    const answers = [
      `| Lane | Shipments |\n|---|---|\n| Chicago → Dallas | 1,300 |\n| ${origin} → ${destination} | 1,234 |`,
      `The busiest lane was Chicago → Dallas, followed by ${origin} → ${destination}.`,
      `Most shipments ran Chicago → Dallas. ${origin} → ${destination} came next.`,
      `The busiest lane was Laredo to Dallas with 1,300 shipments, ahead of ${origin} → ${destination} (1,234).`,
      `${origin} → ${destination} was the busiest intra-city lane, but Laredo → Dallas had the most overall.`,
      `Overall, Laredo → Dallas had the most deliveries, ahead of ${origin} → ${destination}.`,
      `Through September, Laredo → Dallas is the busiest lane, ahead of ${origin} → ${destination}.`,
      `In 2026, LA → Dallas had the most deliveries, ahead of ${origin} → ${destination}.`,
      `Through September, LA → Dallas had the most deliveries, ahead of ${origin} → ${destination}.`,
    ];
    expect(passingFacts(topLane, answers)).toEqual([]);
  });

  it('grades the dashboard cases on the SQL their widgets store', () => {
    const dashboards = ACME_CASES.filter((c) => c.category === 'dashboard');
    expect(dashboards.every((c) => c.case.mode === 'dashboard' && (c.case.expectWidgets?.sqlMustMatch?.length ?? 0) > 0)).toBe(true);
  });

  it('keeps the dashboard cases out of the chat cases', () => {
    expect(ACME_CHAT_CASES.filter((c) => c.category === 'dashboard').map((c) => c.case.id)).toEqual([]);
  });

  it('expects no widget for an out-of-scope question mirrored into the dashboard builder', () => {
    const mirrors = expandModes(ACME_CHAT_CASES.filter((c) => c.category === 'scoping'), ACME_DASHBOARD_VARIANTS, ['dashboard']);
    expect(mirrors.length).toBeGreaterThanOrEqual(5);
    expect(mirrors.filter((m) => !m.case.expectTools?.mustNotCall?.includes('add_dashboard_widget')).map((m) => m.case.id)).toEqual([]);
  });
});
