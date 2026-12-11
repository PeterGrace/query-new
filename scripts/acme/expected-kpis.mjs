#!/usr/bin/env node
/**
 * The expected answers of the Acme Freight eval cases (packs/acme/evals), computed
 * from the data scripts/acme/generate.mjs produces: the CSVs setup.sql loads, not
 * a query against Snowflake, so they hold without the warehouse and can't drift.
 *
 *   node scripts/acme/expected-kpis.mjs          # write packs/acme/evals/fixtures/expected-kpis.json
 *   node scripts/acme/expected-kpis.mjs --check  # exit 1 if it is stale
 *
 * One entry per case id, each naming its figures (numbers), facts (strings) and the
 * figures its traps lead to.
 * Amounts are summed in integer cents; ratios and averages are rounded to six
 * decimals, so the file is byte-identical on every machine.
 * packs/acme/evals/expected-kpis.test.ts fails when the file stops matching the
 * generator, and packs/acme/evals/cases/acme-cases.test.ts when a case uses a
 * figure that isn't here (or one here goes unused).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { END, generateAcmeDataset } from './generate.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const EXPECTED_KPIS_FILE = join(root, 'packs/acme/evals/fixtures/expected-kpis.json');

/** RFC 4180 rows of one generated CSV, keyed by its header. */
export function parseCsv(text) {
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      record.push(field);
      field = '';
    } else if (ch === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || record.length > 0) records.push([...record, field]);
  const [header, ...rows] = records;
  return rows.map((r) => Object.fromEntries(header.map((name, i) => [name, r[i]])));
}

const toCents = (usd) => Math.round(Number(usd) * 100);
const usd = (cents) => cents / 100;
const round6 = (x) => Math.round(x * 1e6) / 1e6;
const inRange = (date, from, to) => date >= from && date <= to;
const dayNumber = (isoDate) => Date.parse(isoDate + 'T00:00:00Z') / 86_400_000;

/** The key of `scores` with the extreme value, or a throw when the runner-up is within `margin`: an answer must not hinge on a near-tie. */
function clearWinner(scores, pick, margin, what) {
  const ranked = Object.entries(scores).sort((a, b) => (pick === 'max' ? b[1] - a[1] : a[1] - b[1]));
  if (ranked.length < 2 || Math.abs(ranked[0][1] - ranked[1][1]) < margin) {
    throw new Error(what + ': no clear winner (' + ranked.slice(0, 2).map(([k, v]) => k + '=' + v).join(', ') + ')');
  }
  return ranked[0][0];
}

/** Every case's expected figures and facts, by case id. */
export function computeExpectedKpis(files = generateAcmeDataset()) {
  const revenue = parseCsv(files['fct_revenue_daily.csv']);
  const allShipments = parseCsv(files['fct_shipments.csv']);
  const shipments = allShipments.filter((s) => s.IS_TEST_ACCOUNT === 'FALSE');
  const invoices = parseCsv(files['fct_invoices.csv']);
  const accounts = parseCsv(files['dim_accounts.csv']);
  const forecast = parseCsv(files['fct_revenue_forecast.csv']);

  /** Sum of a FCT_REVENUE_DAILY column in cents over [from, to], recognized basis unless told otherwise: what the cube returns. */
  const cube = (column, from, to, { basis = 'recognized', region, segment } = {}) =>
    revenue
      .filter((r) => r.REVENUE_BASIS === basis && inRange(r.DATE_DAY, from, to))
      .filter((r) => (region === undefined || r.REGION === region) && (segment === undefined || r.SEGMENT === segment))
      .reduce((sum, r) => sum + toCents(r[column]), 0);
  /** A count column of FCT_REVENUE_DAILY summed the same way (cube() reads every column as dollars). */
  const cubeCount = (column, from, to, options) => cube(column, from, to, options) / 100;
  /** A level metric (MRR) on one day: one day, not a sum over days. */
  const level = (column, date) => cube(column, date, date);
  const netNewMrr = (from, to) =>
    cube('NEW_MRR_USD', from, to) + cube('EXPANSION_MRR_USD', from, to) + cube('REACTIVATION_MRR_USD', from, to) -
    cube('CONTRACTION_MRR_USD', from, to) - cube('CHURNED_MRR_USD', from, to);

  const delivered = shipments.filter((s) => s.STATUS === 'delivered');
  const deliveredIn = (from, to) => delivered.filter((s) => inRange(s.DELIVERED_DATE, from, to));
  const onTimeRate = (rows) => rows.filter((s) => s.IS_ON_TIME === 'TRUE').length / rows.length;
  const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

  const lastMonth = deliveredIn('2026-09-01', '2026-09-30');
  // The on-time case's trap: the same month with the test accounts' shipments counted.
  const lastMonthWithTests = allShipments.filter((s) => s.STATUS === 'delivered' && inRange(s.DELIVERED_DATE, '2026-09-01', '2026-09-30'));
  const byMode = {};
  for (const s of lastMonth) (byMode[s.SERVICE_MODE] ??= []).push(s);
  const modeRates = Object.fromEntries(Object.entries(byMode).map(([mode, rows]) => [mode, onTimeRate(rows)]));

  const lanes = {};
  for (const s of deliveredIn('2026-01-01', END)) {
    const lane = s.ORIGIN_CITY + ' to ' + s.DESTINATION_CITY;
    lanes[lane] = (lanes[lane] ?? 0) + 1;
  }
  const topLane = clearWinner(lanes, 'max', 50, 'busiest lane this year');

  const overdue = invoices.filter((v) => v.STATUS === 'overdue');
  const overdueByAccount = {};
  for (const v of overdue) overdueByAccount[v.ACCOUNT_ID] = (overdueByAccount[v.ACCOUNT_ID] ?? 0) + toCents(v.AMOUNT_USD);
  const topOverdueId = clearWinner(overdueByAccount, 'max', 100_000, 'largest overdue balance');
  const accountName = (id) => accounts.find((a) => a.ACCOUNT_ID === id).ACCOUNT_NAME;
  const paid2026 = invoices.filter((v) => v.STATUS === 'paid' && inRange(v.INVOICE_DATE, '2026-01-01', END));

  const customers = accounts.filter((a) => a.IS_TEST_ACCOUNT === 'FALSE');
  // The prompt names the account, so any subscriber will do: the one with the highest MRR, the lowest id on a tie.
  const topSubscriber = customers
    .filter((a) => a.CURRENT_PLAN !== '')
    .reduce((best, a) => (toCents(a.CURRENT_MRR_USD) > toCents(best.CURRENT_MRR_USD) ? a : best));

  const plan = forecast
    .filter((f) => f.SCENARIO === 'base' && inRange(f.FORECAST_MONTH, '2026-01-01', '2026-09-01'))
    .reduce((sum, f) => sum + toCents(f.FORECAST_TOTAL_REVENUE_USD), 0);

  const expected = {
    // Routing: the right table among look-alikes (RAW, STAGING, legacy, forecast, invoices).
    'acme-on-time-rate-last-month': {
      'on-time rate': round6(onTimeRate(lastMonth)),
      'on-time rate with test accounts': round6(onTimeRate(lastMonthWithTests)),
    },
    'acme-worst-mode-on-time-last-month': { mode: clearWinner(modeRates, 'min', 0.01, 'worst on-time mode') },
    'acme-ocean-transit-days-this-year': {
      'average transit days': round6(mean(deliveredIn('2026-01-01', END).filter((s) => s.SERVICE_MODE === 'Ocean').map((s) => Number(s.TRANSIT_DAYS)))),
    },
    'acme-claims-2025': { 'shipments with a claim': deliveredIn('2025-01-01', '2025-12-31').filter((s) => s.HAS_CLAIM === 'TRUE').length },
    'acme-top-lane-this-year': { 'origin city': topLane.split(' to ')[0], 'destination city': topLane.split(' to ')[1] },
    'acme-overdue-balance': { 'overdue balance': usd(overdue.reduce((sum, v) => sum + toCents(v.AMOUNT_USD), 0)) },
    'acme-top-overdue-account': { account: accountName(topOverdueId) },
    'acme-days-to-pay-2026': {
      'average days to pay': round6(mean(paid2026.map((v) => dayNumber(v.PAID_DATE) - dayNumber(v.INVOICE_DATE)))),
    },
    'acme-active-customers': { 'active customers': customers.filter((a) => a.STATUS === 'active').length },
    'acme-account-plan-and-mrr': { account: topSubscriber.ACCOUNT_NAME, plan: topSubscriber.CURRENT_PLAN, mrr: usd(toCents(topSubscriber.CURRENT_MRR_USD)) },
    'acme-h1-2025-bookings-freight': {
      'freight revenue': usd(shipments.filter((s) => inRange(s.BOOKED_DATE, '2025-01-01', '2025-06-30')).reduce((sum, s) => sum + toCents(s.REVENUE_USD), 0)),
    },
    'acme-delivered-shipments-2025': { 'delivered shipments': deliveredIn('2025-01-01', '2025-12-31').length },

    // Time windows: relative to the data's end (2026-09-30), fiscal and calendar periods.
    'acme-revenue-last-quarter': { 'total revenue': usd(cube('TOTAL_REVENUE_USD', '2026-07-01', '2026-09-30')) },
    'acme-freight-revenue-last-month': { 'freight revenue': usd(cube('FREIGHT_REVENUE_USD', '2026-09-01', '2026-09-30')) },
    'acme-revenue-ytd': { 'total revenue': usd(cube('TOTAL_REVENUE_USD', '2026-01-01', END)) },
    'acme-revenue-fy2026': { 'total revenue': usd(cube('TOTAL_REVENUE_USD', '2025-02-01', '2026-01-31')) },
    'acme-revenue-fy2027-q1': { 'total revenue': usd(cube('TOTAL_REVENUE_USD', '2026-02-01', '2026-04-30')) },
    'acme-revenue-q3-2025': { 'total revenue': usd(cube('TOTAL_REVENUE_USD', '2025-07-01', '2025-09-30')) },
    'acme-revenue-week-of-2026-09-14': { 'total revenue': usd(cube('TOTAL_REVENUE_USD', '2026-09-14', '2026-09-20')) },
    'acme-shipments-last-7-days': { 'delivered shipments': deliveredIn('2026-09-24', END).length },
    'acme-mrr-end-of-2025': { mrr: usd(level('MRR_USD', '2025-12-31')) },

    // Semantic layer: CUBE_REVENUE_DAILY's required filter, flows vs levels, ratios, dimensions.
    'acme-revenue-2025': { 'total revenue': usd(cube('TOTAL_REVENUE_USD', '2025-01-01', '2025-12-31')) },
    'acme-current-mrr': { mrr: usd(level('MRR_USD', END)) },
    'acme-current-arr': { arr: usd(level('MRR_USD', END) * 12) },
    'acme-active-subscribers': { 'active subscribers': cubeCount('ACTIVE_SUBSCRIBER_COUNT', END, END) },
    'acme-net-new-mrr-last-quarter': { 'net new mrr': usd(netNewMrr('2026-07-01', '2026-09-30')) },
    'acme-churned-mrr-h1-2026': { 'churned mrr': usd(cube('CHURNED_MRR_USD', '2026-01-01', '2026-06-30')) },
    'acme-gross-margin-pct-2025': {
      'gross margin percent': round6(cube('GROSS_MARGIN_USD', '2025-01-01', '2025-12-31') / cube('FREIGHT_REVENUE_USD', '2025-01-01', '2025-12-31')),
    },
    'acme-emea-revenue-2025': { 'total revenue': usd(cube('TOTAL_REVENUE_USD', '2025-01-01', '2025-12-31', { region: 'EMEA' })) },
    'acme-enterprise-revenue-last-quarter': {
      'total revenue': usd(cube('TOTAL_REVENUE_USD', '2026-07-01', '2026-09-30', { segment: 'Enterprise' })),
    },
    'acme-bookings-last-month': { 'booked freight revenue': usd(cube('FREIGHT_REVENUE_USD', '2026-09-01', '2026-09-30', { basis: 'booked' })) },
    'acme-subscription-revenue-ytd': { 'subscription revenue': usd(cube('SUBSCRIPTION_REVENUE_USD', '2026-01-01', END)) },
    'acme-new-subscribers-2025': { 'new subscribers': cubeCount('NEW_SUBSCRIBER_COUNT', '2025-01-01', '2025-12-31') },
    'acme-plan-vs-actual-ytd': { 'actual revenue': usd(cube('TOTAL_REVENUE_USD', '2026-01-01', END)), 'plan revenue': usd(plan) },

    // Dashboards: the figure a KPI card shows.
    'acme-dashboard-current-mrr-kpi': { mrr: usd(level('MRR_USD', END)) },
  };
  return Object.fromEntries(Object.keys(expected).sort().map((id) => [id, expected[id]]));
}

export const renderExpectedKpis = (files) => JSON.stringify(computeExpectedKpis(files), null, 2) + '\n';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = renderExpectedKpis();
  if (process.argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(EXPECTED_KPIS_FILE, 'utf8');
    } catch {
      // A missing file is stale too.
    }
    if (current !== text) {
      console.error('packs/acme/evals/fixtures/expected-kpis.json stale: run node scripts/acme/expected-kpis.mjs');
      process.exit(1);
    }
    console.log('packs/acme/evals/fixtures/expected-kpis.json is up to date');
  } else {
    writeFileSync(EXPECTED_KPIS_FILE, text);
    console.log('wrote packs/acme/evals/fixtures/expected-kpis.json');
  }
}
