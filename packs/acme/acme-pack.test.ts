import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { ADMIN_NAV } from '@/app/settings/admin/nav';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { referencedOrgSecretNames } from '@/lib/org-config/secret-names';
import { readDemoPack } from '@/lib/orgs/demo-packs';
import {
  CUBE,
  CUBE_DIMENSION_NAMES,
  CUBE_METRIC_NAMES,
  DATABASE,
  READER_ROLE,
  REGION_NAMES,
  SEGMENTS,
  TEST_SHIPMENTS_PER_MONTH,
  fitMonthlyTrend,
  generateAcmeDataset,
  renderWarehouseFiles,
} from '../../scripts/acme/generate.mjs';
import { parseCsv } from '../../scripts/acme/expected-kpis.mjs';

// packs/acme must describe the warehouse scripts/acme/generate.mjs builds: a
// table, dimension or metric the pack names but setup.sql doesn't create
// would send the agent (and the G2 evals) after something that isn't there.

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const pack = parseOrgConfigFiles({
  orgYaml: read('org.yaml'),
  semanticYaml: read('semantic.yaml'),
  knowledgeMd: read('knowledge.md'),
});
const { org, semantic } = pack;
const setupSql = read('warehouse/setup.sql');

/** SCHEMA.NAME of every table, view and semantic view setup.sql creates. */
const created = new Set(
  [...setupSql.matchAll(/^CREATE OR REPLACE (?:TABLE|VIEW|SEMANTIC VIEW) (\w+)\.(\w+)\.(\w+)/gm)].map(([, db, schema, name]) => {
    expect(db).toBe(DATABASE);
    return `${schema}.${name}`;
  }),
);
const createdNames = new Set([...created].map((q) => q.split('.')[1]));

/** Whether a pack reference (NAME, SCHEMA.NAME or DATABASE.SCHEMA.NAME, any case) names a created object. */
function exists(ref: string): boolean {
  const parts = ref.toUpperCase().split('.');
  if (parts.length === 1) return createdNames.has(parts[0]);
  if (parts.length === 3 && parts[0] !== DATABASE) return false;
  return created.has(parts.slice(-2).join('.'));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('packs/acme', () => {
  it('validates strictly', () => {
    expect(org.org.id).toBe('acme');
    expect(semantic.cubes.filter((c) => c.primary).map((c) => c.name)).toEqual([CUBE]);
    expect(pack.knowledge).toContain('2026-09-30');
  });

  it('connects as the read-only role to the generated database', () => {
    expect(org.warehouse).toMatchObject({ database: DATABASE, schema: 'MARTS', role: READER_ROLE });
    expect(org.catalog.answerSurface).toMatchObject({ database: DATABASE, schemas: ['marts'] });
    expect(setupSql).toContain(`CREATE ROLE IF NOT EXISTS ${READER_ROLE} `);
    // USAGE and SELECT only: the role is the access control (docs/SNOWFLAKE_SETUP.md).
    const grants = [...setupSql.matchAll(new RegExp(`^GRANT (.+?) ON .+ TO ROLE ${READER_ROLE};$`, 'gm'))].map((m) => m[1]);
    expect(grants.length).toBeGreaterThan(10);
    expect(new Set(grants)).toEqual(new Set(['USAGE', 'SELECT']));
  });

  it('names only tables setup.sql creates', () => {
    const refs = [
      ...semantic.cubes.flatMap((c) => [c.name, ...c.inputTables]),
      ...semantic.routingRules.flatMap((r) => [r.prefer, ...r.avoid]),
      ...semantic.retiredTables.map((t) => t.name),
      ...semantic.retiredTables.map((t) => t.replacement!.split(' ')[0]),
      ...org.catalog.joins.flatMap((j) => [j.from, j.to].map((ref) => ref.split('.')[0])),
      org.catalog.calendarTable!,
      org.catalog.qualifiedNameExample!,
    ];
    expect(refs.filter((ref) => !exists(ref))).toEqual([]);
  });

  it("names only the cube's dimensions and metrics", () => {
    const cube = semantic.cubes[0];
    const dimensions = [
      ...cube.dimensions.map((d) => d.name),
      ...cube.requiredFilters.map((f) => f.column),
      ...cube.snapshotFlags.map((f) => f.column),
      ...semantic.routingRules.flatMap((r) => r.dimensions),
    ];
    const metrics = [
      ...semantic.metrics.map((m) => m.name),
      ...cube.metricChoices.flatMap((c) => c.metrics),
      ...cube.flowExamples,
      ...cube.unflaggedFlows!.metrics,
    ];
    const sql = semantic.referenceQueries.map((q) => q.sql).join('\n');
    dimensions.push(...(sql.match(/\bDIM_\w+/g) ?? []));
    metrics.push(...(sql.match(/\bMETRIC_\w+/g) ?? []));
    expect(dimensions.filter((d) => !CUBE_DIMENSION_NAMES.includes(d))).toEqual([]);
    expect(metrics.filter((m) => !CUBE_METRIC_NAMES.includes(m))).toEqual([]);
    // Every metric the cube publishes is declared, so the prompts list it with its kind.
    expect(semantic.metrics.map((m) => m.name).sort()).toEqual([...CUBE_METRIC_NAMES].sort());
  });

  it('lists the dimension values the data has', () => {
    const values = Object.fromEntries(semantic.cubes[0].dimensions.map((d) => [d.name, d.values]));
    expect(values.DIM_REGION).toEqual(REGION_NAMES);
    expect(values.DIM_SEGMENT).toEqual(SEGMENTS);
    expect(values.DIM_REVENUE_BASIS).toEqual(['recognized', 'booked']);
  });
});

// Each generates the whole dataset: synchronous CPU work a timer can't interrupt, only
// fail afterwards on a slow or loaded machine. 0 turns vitest's limit off.
const NO_TIME_LIMIT = 0;

// The dataset is a pure function of the seed, so the tests that only read it share one generation. Frozen: a test
// that wrote to it would leak into the others.
let dataset: Readonly<Record<string, string>> | undefined;
const acmeDataset = () => (dataset ??= Object.freeze(generateAcmeDataset() as Record<string, string>));

// The demo org prod hosts from this pack (DEMO_ORG_PACKS=acme, src/lib/orgs/demo-orgs.ts).
describe('packs/acme/demo', () => {
  const demo = readDemoPack('acme', fileURLToPath(new URL('../../', import.meta.url)));

  it("is Acme Freight at acme-freight, owned by owner@ with admin@ as admin, on the pack's semantic layer and knowledge", () => {
    expect(demo).toMatchObject({ slug: 'acme-freight', name: 'Acme Freight', owners: ['owner@example.com'], admins: ['admin@example.com'] });
    expect(demo.files.semanticYaml).toBe(read('semantic.yaml'));
    expect(demo.files.knowledgeMd).toBe(read('knowledge.md'));
  });

  it("differs from the pack's org.yaml only where a tenant org has to", () => {
    const tenantFree = (text: string) => {
      const doc = parseYaml(text);
      delete doc.auth;
      delete doc.llm;
      delete doc.warehouse.auth.secretRef;
      return doc;
    };
    expect(tenantFree(read('demo/org.yaml'))).toEqual(tenantFree(read('org.yaml')));
  });

  it('reads no env, and demo.yaml fills every secret it names', () => {
    const envRefs: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string' && value.startsWith('env:')) envRefs.push(value);
      else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(parseYaml(read('demo/org.yaml')));
    expect(envRefs).toEqual([]);
    const { org: demoOrg } = parseOrgConfigFiles(demo.files);
    expect(referencedOrgSecretNames(demoOrg)).toEqual(demo.secrets.map((s) => s.name).sort());
    expect(demoOrg.llm).toMatchObject({ provider: 'bedrock', apiKeyRef: 'secret:ACME_DEMO_BEDROCK_API_KEY' });
  });

  it("copies none of the deployment's own keys into the org", () => {
    // Its admins choose where its LLM key goes (llm.baseUrl), and the
    // deployment's Snowflake token isn't restricted to ACME_QUERY_RO.
    const envs = demo.secrets.map((s) => s.env);
    for (const own of ['AWS_BEARER_TOKEN_BEDROCK', 'ANTHROPIC_API_KEY', 'SNOWFLAKE_TOKEN']) expect(envs).not.toContain(own);
  });

  it("connects as Acme's own Snowflake user, role and warehouse", () => {
    // Another org's service user may have default secondary roles, so a role granted to it
    // would reach every one of that org's sessions: Acme gets a user of its own, and a
    // warehouse of its own, since OPERATE/MONITOR on a shared one shows other orgs'
    // queries (warehouse/README.md, step 3).
    const { org: demoOrg } = parseOrgConfigFiles(demo.files);
    for (const config of [org, demoOrg]) {
      expect(config.warehouse).toMatchObject({ username: 'ACME_QUERY_SVC', role: 'ACME_QUERY_RO', warehouse: 'ACME_QUERY_WH' });
    }
  });
});

describe('packs/acme/warehouse', () => {
  // data.sha256 pins every CSV byte; setup.sql and verify.sql are rendered from the same spec.
  it('matches the generator (run node scripts/acme/generate.mjs)', () => {
    const files = renderWarehouseFiles(acmeDataset());
    for (const [name, text] of Object.entries(files)) expect(read(`warehouse/${name}`), name).toBe(text);
  }, NO_TIME_LIMIT);

  it('verifies with the reader role alone, secondary roles off', () => {
    const statements = read('warehouse/verify.sql').split('\n').filter((l) => l && !l.startsWith('--'));
    expect(statements.slice(0, 2)).toEqual(['USE SECONDARY ROLES NONE;', `USE ROLE ${READER_ROLE};`]);
  });

  it('points at Settings pages that exist', () => {
    const pages = new Set(ADMIN_NAV.filter((i) => i.href.startsWith('/settings/admin/')).map((i) => `Settings → Admin → ${i.label}`));
    const mentioned = [...read('warehouse/README.md').matchAll(/Settings(?: → [^→*]+?(?= →|\*\*))+/g)].map((m) => m[0]);
    expect(mentioned.length).toBeGreaterThan(0);
    expect(mentioned.filter((path) => ![...pages].some((page) => path === page || path.startsWith(`${page} →`)))).toEqual([]);
  });

  it('does not depend on the date it is generated on', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2031-07-04T03:21:00Z'));
    expect(renderWarehouseFiles()['data.sha256']).toBe(read('warehouse/data.sha256'));
  }, NO_TIME_LIMIT);
});

// The data has to read like a freight business, or the agent's answers do not either.
describe('packs/acme/warehouse data', () => {
  let files: Record<string, string>;
  beforeAll(() => {
    files = acmeDataset();
  }, NO_TIME_LIMIT);

  // Road and rail links between the generator's countries, kept apart from its LANDMASS on purpose.
  const byLand = [['US', 'CA', 'MX'], ['DE', 'NL', 'GB', 'FR', 'PL'], ['BR', 'CL']];
  const joinedByLand = (a: string, b: string) => a === b || byLand.some((g) => g.includes(a) && g.includes(b));
  const lane = (s: Record<string, string>) => `${s.SERVICE_MODE} ${s.ORIGIN_CITY} to ${s.DESTINATION_CITY}`;
  const seaOrAir = (s: Record<string, string>) => ['Ocean', 'Air'].includes(s.SERVICE_MODE);

  it('runs every shipment between two different cities', () => {
    const sameCity = parseCsv(files['fct_shipments.csv']).filter((s) => s.ORIGIN_CITY === s.DESTINATION_CITY);
    expect(sameCity).toHaveLength(0);
  });

  it('runs truckload, LTL and intermodal only between countries joined by land', () => {
    const overWater = parseCsv(files['fct_shipments.csv'])
      .filter((s) => !seaOrAir(s))
      .filter((s) => !joinedByLand(s.ORIGIN_COUNTRY_CODE, s.DESTINATION_COUNTRY_CODE))
      .map(lane);
    expect(new Set(overWater)).toEqual(new Set());
  });

  it('runs ocean and air only between countries not joined by land', () => {
    const overLand = parseCsv(files['fct_shipments.csv'])
      .filter(seaOrAir)
      .filter((s) => joinedByLand(s.ORIGIN_COUNTRY_CODE, s.DESTINATION_COUNTRY_CODE))
      .map(lane);
    expect(new Set(overLand)).toEqual(new Set());
  });

  it('ships by ocean and air across the sea within APAC', () => {
    const intraApac = parseCsv(files['fct_shipments.csv']).filter(
      (s) => seaOrAir(s) && s.ORIGIN_REGION === 'APAC' && s.DESTINATION_REGION === 'APAC',
    );
    expect(intraApac.length).toBeGreaterThan(0);
  });

  // The on-time case's trap needs the test accounts to move September's rate by a fixed amount, not by what the RNG draws.
  it('delivers a fixed number of late test-account shipments in September', () => {
    const september = parseCsv(files['fct_shipments.csv']).filter(
      (s) => s.IS_TEST_ACCOUNT === 'TRUE' && s.STATUS === 'delivered' && s.DELIVERED_DATE.startsWith('2026-09-'),
    );
    const testAccounts = parseCsv(files['dim_accounts.csv']).filter((a) => a.IS_TEST_ACCOUNT === 'TRUE');
    expect(testAccounts).toHaveLength(8);
    expect(september).toHaveLength(testAccounts.length * TEST_SHIPMENTS_PER_MONTH);
    expect(september.filter((s) => s.IS_ON_TIME !== 'FALSE')).toEqual([]);
  });

  // A month swings on a few large ocean bookings, so the band is 20%: the old plan (2025 x 1.15-1.21) was about 40% under.
  it('plans each month of 2026 within 20% of its actual revenue', () => {
    const cents = (usd: string) => Math.round(Number(usd) * 100);
    const actual = new Map<string, number>();
    for (const r of parseCsv(files['fct_revenue_daily.csv'])) {
      if (r.REVENUE_BASIS !== 'recognized' || !r.DATE_DAY.startsWith('2026-')) continue;
      actual.set(r.MONTH_START_DATE, (actual.get(r.MONTH_START_DATE) ?? 0) + cents(r.TOTAL_REVENUE_USD));
    }
    const plan = new Map<string, number>();
    for (const f of parseCsv(files['fct_revenue_forecast.csv'])) {
      if (f.SCENARIO === 'base') plan.set(f.FORECAST_MONTH, (plan.get(f.FORECAST_MONTH) ?? 0) + cents(f.FORECAST_TOTAL_REVENUE_USD));
    }
    // Months with actuals: January to September 2026.
    expect(actual.size).toBe(9);
    // Negated so that a month with no plan (NaN ratio) counts as off plan.
    const offPlan = [...actual].filter(([month, revenue]) => !(Math.abs((plan.get(month) ?? Number.NaN) / revenue - 1) <= 0.2));
    expect(offPlan).toEqual([]);
  });
});

describe('fitMonthlyTrend', () => {
  it('recovers a straight line through twelve months and carries it on', () => {
    const trend = fitMonthlyTrend(Array.from({ length: 12 }, (_, i) => 100 + 5 * (i + 1)), 'test');
    expect(trend(1)).toBeCloseTo(105, 9);
    expect(trend(13)).toBeCloseTo(165, 9);
  });

  it('throws on a missing month instead of planning NaN', () => {
    const ys = Array.from({ length: 12 }, (_, i) => (i === 4 ? Number.NaN : 100));
    expect(() => fitMonthlyTrend(ys, 'EMEA 2025 revenue')).toThrow('EMEA 2025 revenue needs 12 finite months');
  });

  it('throws on fewer than twelve months', () => {
    expect(() => fitMonthlyTrend(Array(11).fill(100), 'APAC 2025 revenue')).toThrow('APAC 2025 revenue needs 12 finite months');
  });
});
