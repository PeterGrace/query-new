import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { metricsDocSynonyms, scopeMetricsDocs } from './metrics-docs';
import { getMetricsDocsSchema, githubTools, withMetricsDocsDescription } from './github';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../../../../${rel}`, import.meta.url)), 'utf8');
// A full pack: Example Co's fixture, its dbt section naming the doc's metric families (metricsDocCovers).
const PACK = parseOrgConfigFiles({ orgYaml: read('src/lib/org-config/__fixtures__/packs/example/org.yaml') });
// The core sections a pack names for its doc (integrations.dbt.metricsDocCoreSections), after DOC's headings.
const CORE = [
  'overview',
  'snowflake environment',
  'metrics tree',
  'how to use these definitions',
  'mrr model parameter',
  'definitions',
  'available cubes (semantic views)',
  'querying cubes',
  'quick reference: common questions → queries',
];

// The heading shapes of a production dbt metrics doc.
const DOC = `# Metrics Tree — Agent Reference Guide

## Overview
Read this first.

## Snowflake Environment
Database REPORTING.

## Metrics Tree
ARR -> cube_accounts_daily

## Metric Definitions & SQL

### How to Use These Definitions
Use the SQL as written.

### Definitions
Glossary.

### 1. Revenue Metrics

#### 1.1 ARR (Annual Recurring Revenue)
SELECT METRIC_ARR FROM cube_accounts_daily

#### 1.2 MRR (Monthly Recurring Revenue)
SELECT METRIC_MRR FROM cube_accounts_daily

### 4. User & Engagement Metrics
Caveat: activity excludes bots.

#### 4.2 Active Users (DAU / WAU / MAU)
SELECT DAU FROM fact_user_activity

## Available Cubes (Semantic Views)
cube_accounts_daily, cube_revenue_daily

### Querying Cubes
\`\`\`sql
# not a heading
SELECT * FROM SEMANTIC_VIEW(...)
\`\`\`

## Net New vs Coupon Conversion (32-day rule, self-serve)
Net new is first payment within 32 days. Mentions MRR once.

## Metrics Tree Extension Plan

### Phase 4: Self-Service Metrics (Future)
Later.

## Quick Reference: Common Questions → Queries
What is ARR? -> 1.1`;

describe('scopeMetricsDocs', () => {
  it('returns the whole doc without topics', () => {
    expect(scopeMetricsDocs(DOC, [], CORE)).toBe(DOC);
    expect(scopeMetricsDocs(DOC, ['  '], CORE)).toBe(DOC);
  });

  it('always includes the core reference', () => {
    const out = scopeMetricsDocs(DOC, ['nothing matches this'], CORE);
    for (const core of ['## Overview', '## Snowflake Environment', '## Metrics Tree\n', '### How to Use These Definitions', '### Definitions', '## Available Cubes', '### Querying Cubes', '## Quick Reference']) {
      expect(out).toContain(core);
    }
    expect(out).not.toContain('SELECT METRIC_ARR');
  });

  it('includes a heading match with its parent heading, and lists what it left out', () => {
    const out = scopeMetricsDocs(DOC, ['ARR'], CORE);
    expect(out).toContain('### 1. Revenue Metrics');
    expect(out).toContain('#### 1.1 ARR (Annual Recurring Revenue)\nSELECT METRIC_ARR FROM cube_accounts_daily');
    expect(out).not.toContain('SELECT DAU');
    expect(out).toContain('## Other sections (not shown)');
    expect(out).toContain('- 4.2 Active Users (DAU / WAU / MAU)');
    expect(out).toMatch(/Scoped to: ARR\b/);
  });

  it('includes a parent section\'s own text above a matched subsection', () => {
    const out = scopeMetricsDocs(DOC, ['DAU'], CORE);
    expect(out).toContain('### 4. User & Engagement Metrics\nCaveat: activity excludes bots.');
  });

  it('does not match the title heading', () => {
    const out = scopeMetricsDocs(DOC, ['agent reference'], CORE);
    expect(out).not.toContain('SELECT METRIC_ARR');
  });

  it('keeps fenced code inside its section', () => {
    const out = scopeMetricsDocs(DOC, ['nothing matches this'], CORE);
    expect(out).toContain('# not a heading\nSELECT * FROM SEMANTIC_VIEW(...)');
    expect(out).not.toContain('- not a heading');
  });

  it('includes everything under a matching heading', () => {
    const out = scopeMetricsDocs(DOC, ['revenue metrics'], CORE);
    expect(out).toContain('SELECT METRIC_ARR');
    expect(out).toContain('SELECT METRIC_MRR');
  });

  it('adds sections that only mention a topic in their text, matching case-insensitively', () => {
    const out = scopeMetricsDocs(DOC, ['first payment'], CORE);
    expect(out).toContain('## Net New vs Coupon Conversion');
  });

  it('includes no core sections when none are configured', () => {
    const out = scopeMetricsDocs(DOC, ['DAU'], []);
    expect(out).toContain('#### 4.2 Active Users (DAU / WAU / MAU)');
    for (const core of ['## Overview', '## Snowflake Environment', '### Querying Cubes', '## Quick Reference']) {
      expect(out).not.toContain(core);
    }
    expect(out).toContain('## Other sections (not shown)\n- Overview\n- Snowflake Environment');
  });

  it('matches configured headings ignoring case, backticks and section numbers', () => {
    const doc = '# Title\n\n## 1. `Overview`\nRead this first.\n\n## Other\nx';
    expect(scopeMetricsDocs(doc, ['nothing matches this'], ['overview'])).toContain('## 1. `Overview`\nRead this first.');
    expect(scopeMetricsDocs(doc, ['nothing matches this'], ['2. `OVERVIEW`'])).toContain('Read this first.');
  });

  it('degrades to the full doc when it has no headings', () => {
    expect(scopeMetricsDocs('plain text', ['ARR'], CORE)).toBe('plain text');
  });
});

describe('the get_metrics_docs description', () => {
  // As main sent it before metricsDocCovers existed, with the pack's metric families listed.
  const FROM_PACK =
    'Fetch the official metrics reference guide for the dbt project. This is the single source of truth for ALL metrics — revenue (ARR, MRR), accounts, and subscriptions. It includes the correct Snowflake tables, ready-to-run SQL, available dimensions, and caveats for every metric. Call this before answering any question that involves querying or reporting a metric to ensure you use the right table, filters, and formula. Pass topics with the metrics the question is about: you get the core reference (how to read it, which table serves which metric, the cubes, common queries) plus the matching sections, and a list of the other sections to ask for if you need them. Omit topics only when you need the whole document; every call adds its text to the conversation.';
  const describedFor = (cfg: Parameters<typeof withMetricsDocsDescription>[1]) =>
    withMetricsDocsDescription(githubTools, cfg).find((t) => t.name === 'get_metrics_docs')!.description;
  const dbt = (extra: string) =>
    parseOrgConfigFiles({ orgYaml: `integrations:\n  dbt:\n    repo: acme/dbt\n    tokenRef: env:T\n${extra}` });

  it('is the pack\'s, word for word, from its metricsDocCovers', () => {
    expect(describedFor(PACK)).toBe(FROM_PACK);
  });

  it('names no metrics in the static definition', () => {
    const description = githubTools.find((t) => t.name === 'get_metrics_docs')!.description;
    expect(description).toBe(FROM_PACK.replace(/ — revenue .*? and subscriptions/, ''));
    expect(description).toContain('single source of truth for ALL metrics. It includes');
  });

  it.each([
    ['nothing configured', undefined],
    ['a saved config without dbt', parseOrgConfigFiles({})],
    ['no covers', dbt('    metricsDocPath: docs/metrics.md\n')],
    ['covers but no doc', dbt('    metricsDocCovers: [revenue]\n')],
    ['a disabled integration', dbt('    enabled: false\n    metricsDocPath: docs/metrics.md\n    metricsDocCovers: [revenue]\n')],
  ])('is the static one with %s', (_, cfg) => {
    expect(withMetricsDocsDescription(githubTools, cfg)).toBe(githubTools);
  });

  it('lists another org\'s metric families, and leaves the other tools alone', () => {
    const tools = withMetricsDocsDescription(githubTools, dbt('    metricsDocPath: m.md\n    metricsDocCovers: [bookings, active seats]\n'));
    expect(tools.find((t) => t.name === 'get_metrics_docs')!.description).toContain(
      'single source of truth for ALL metrics — bookings and active seats. It includes',
    );
    expect(tools.filter((t) => t.name !== 'get_metrics_docs')).toEqual(githubTools.filter((t) => t.name !== 'get_metrics_docs'));
    expect(githubTools.find((t) => t.name === 'get_metrics_docs')!.description).not.toContain('bookings');
  });

  it('is applied by run.ts to the tools of every mode, from the run\'s prompt config', () => {
    const run = read('src/lib/agent/zidane/run.ts');
    const apply = run.indexOf('anthropicTools = withMetricsDocsDescription(anthropicTools, orgConfig);');
    expect(apply).toBeGreaterThan(0);
    // After every mode's choice of tools, and before they are handed to zidane.
    expect([...run.matchAll(/anthropicTools = /g)].at(-1)!.index).toBe(apply);
    expect(run.indexOf('buildZidaneToolMap(anthropicTools')).toBeGreaterThan(apply);
  });
});

describe('get_metrics_docs input', () => {
  it('takes optional topics', () => {
    expect(getMetricsDocsSchema.parse({})).toEqual({});
    expect(getMetricsDocsSchema.parse({ topics: ['ARR'] })).toEqual({ topics: ['ARR'] });
  });

  it('accepts a single topic string', () => {
    expect(getMetricsDocsSchema.parse({ topics: 'ARR' })).toEqual({ topics: ['ARR'] });
  });

  it('caps the number and length of topics', () => {
    expect(() => getMetricsDocsSchema.parse({ topics: Array(21).fill('x') })).toThrow();
    expect(() => getMetricsDocsSchema.parse({ topics: ['x'.repeat(101)] })).toThrow();
  });
});

describe('metricsDocSynonyms', () => {
  it('reads a numbered "Name (Other Name)" heading with an acronym as a synonym pair', () => {
    expect(metricsDocSynonyms('# Metrics Tree\n#### 1.1 ARR (Annual Recurring Revenue)')).toEqual([['ARR', 'Annual Recurring Revenue']]);
  });

  it('reads a heading without its backticks', () => {
    expect(metricsDocSynonyms('## `MRR` (Monthly Recurring Revenue)')).toEqual([['MRR', 'Monthly Recurring Revenue']]);
  });

  it('ignores a heading-like line inside a code block', () => {
    expect(metricsDocSynonyms(['```sql', '# ARPU (Average Revenue Per User)', '```'].join('\n'))).toEqual([]);
  });

  it.each(['#### 4.2 Active Users (DAU / WAU / MAU)', '## Revenue (MRR, ARR)', '## Net New vs Coupon Conversion (32-day rule, self-serve)'])(
    'reads no synonyms from a heading with several terms in its parentheses: %s',
    (heading) => {
      expect(metricsDocSynonyms(heading)).toEqual([]);
    },
  );

  it('drops a parenthesized qualifier that starts with a digit', () => {
    expect(metricsDocSynonyms('## ARR (30-Day)')).toEqual([]);
  });

  it.each(['#### 4.3 Active Builders (Users Who Sent Prompts)', '### Fact Tables (in `REPORTING.MARTS`)'])(
    'reads no synonyms from a pair without an acronym: %s',
    (heading) => {
      expect(metricsDocSynonyms(heading)).toEqual([]);
    },
  );
});
