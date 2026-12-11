import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { ACME_MANIFEST, acmeWarehouse } from './__fixtures__/acme';
import { collectWarehouseMetadata } from './collect';
import { parseDbtManifest } from './dbt-manifest';
import { applySuggestions, draftFromMetadata, finishDraft, skipsColumns, type DraftSuggestions } from './draft';
import { bringBackChanges, dismissChanges, dismissedChanges, finishRefresh, mergeRefresh, pendingChanges, refreshChanges } from './refresh';
import type { RefreshChange, WarehouseMetadata } from './types';

/** Refresh drafts over Acme's fixture warehouse: what a re-run proposes against the config an earlier draft became. */

const DRAFTED_AT = new Date('2026-11-02T12:00:00Z');
const manifest = parseDbtManifest(JSON.stringify(ACME_MANIFEST));
let acme: WarehouseMetadata;

beforeAll(async () => {
  acme = await collectWarehouseMetadata(acmeWarehouse().run, { skipColumnsOf: skipsColumns });
});

const metadata = (): WarehouseMetadata => structuredClone(acme);
const SUGGESTIONS: DraftSuggestions = {
  cubes: [],
  metrics: [{ name: 'ACTIVE_CUSTOMERS', kind: 'level' }],
  routingRules: [{ when: 'order questions', prefer: 'fct_orders' }],
};

function working(meta = metadata(), suggestions: DraftSuggestions = SUGGESTIONS) {
  const draft = draftFromMetadata(meta, manifest);
  applySuggestions(draft, structuredClone(suggestions));
  return draft;
}

/** The config the first draft became once accepted whole, with an admin's comments. */
function stored() {
  const { files } = finishDraft(working(), '', DRAFTED_AT);
  return {
    orgYaml: `# Acme config\norg:\n  displayName: Acme # ours\n${files.orgYaml}`,
    semanticYaml: `# Curated by the data team\n${files.semanticYaml}`,
    knowledgeMd: '# Acme\n',
  };
}

/** Acme with a second semantic view over FCT_RENTALS, publishing RENTALS_COUNT. */
function withRentals(): WarehouseMetadata {
  const meta = metadata();
  meta.semanticViews.push({
    schema: 'MARTS',
    name: 'SV_RENTALS',
    comment: 'Rentals by store',
    tables: [{ name: 'RENTALS', baseTable: 'ANALYTICS.MARTS.FCT_RENTALS' }],
    dimensions: [{ name: 'STORE', table: 'RENTALS', dataType: 'TEXT', comment: 'Rental store', expression: 'rentals.store' }],
    metrics: [{ name: 'RENTALS_COUNT', table: 'RENTALS', dataType: 'NUMBER', comment: 'Rentals started', expression: 'COUNT(*)' }],
  });
  return meta;
}

const ids = (changes: RefreshChange[]) => changes.map((c) => c.id);
const labels = (changes: RefreshChange[]) => changes.map((c) => c.label);

describe('refreshChanges', () => {
  it('proposes nothing when the warehouse has not changed since the config was drafted', () => {
    const drafted = finishDraft(working(), '', DRAFTED_AT);
    expect(refreshChanges(drafted, stored()).changes).toEqual([]);
  });

  it('proposes only the new semantic view and its metric', () => {
    const drafted = finishDraft(working(withRentals()), '', DRAFTED_AT);
    const { changes } = refreshChanges(drafted, stored());
    expect(labels(changes)).toEqual(['New cube ANALYTICS.MARTS.SV_RENTALS', 'New metric RENTALS_COUNT']);
    expect(changes[0]).toMatchObject({ file: 'semantic.yaml', group: 'cubes', action: 'add', path: ['cubes'], provenance: { source: 'semantic_view', confidence: 'high' } });
    expect(changes[0].value).toMatchObject({ name: 'ANALYTICS.MARTS.SV_RENTALS', inputTables: ['ANALYTICS.MARTS.FCT_RENTALS'], dimensions: [{ name: 'STORE', description: 'Rental store' }] });
    expect(changes[1]).toMatchObject({ group: 'metrics', value: { name: 'RENTALS_COUNT', kind: 'unknown', cube: 'ANALYTICS.MARTS.SV_RENTALS' } });
  });

  it('flags the guessed values inside a new item', () => {
    const meta = withRentals();
    meta.semanticViews[1].metrics[0].name = 'NEW_RENTALS';
    const { changes } = refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), stored());
    expect(changes.find((c) => c.label === 'New metric NEW_RENTALS')?.guesses).toEqual(['kind: guessed from the metric name; needs confirmation']);
  });

  it('proposes a new dimension on a cube the config has', () => {
    const meta = metadata();
    meta.semanticViews[0].dimensions.push({ name: 'STORE', table: 'ORDERS', dataType: 'TEXT', comment: 'Order store', expression: 'orders.store' });
    const { changes } = refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), stored());
    expect(changes).toEqual([
      expect.objectContaining({ group: 'dimensions', action: 'add', path: ['cubes', { name: 'ANALYTICS.MARTS.SV_REVENUE' }, 'dimensions'], value: { name: 'STORE', description: 'Order store' } }),
    ]);
  });

  it('proposes a changed warehouse description in place of the current one, showing both', () => {
    const meta = metadata();
    meta.semanticViews[0].metrics[0].comment = 'Order amount before refunds and discounts';
    const { changes } = refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), stored());
    expect(changes).toEqual([
      expect.objectContaining({
        group: 'descriptions',
        action: 'set',
        path: ['metrics', { name: 'GROSS_REVENUE' }, 'description'],
        before: 'Order amount before refunds',
        value: 'Order amount before refunds and discounts',
        label: 'Description of metric GROSS_REVENUE',
      }),
    ]);
  });

  it("fills a missing description from the LLM but never replaces one with the LLM's", () => {
    const suggestions = { ...SUGGESTIONS, metrics: [...SUGGESTIONS.metrics, { name: 'NEW_CUSTOMERS', description: 'First orders' }] };
    const filled = refreshChanges(finishDraft(working(metadata(), suggestions), '', DRAFTED_AT), stored()).changes;
    expect(filled).toEqual([expect.objectContaining({ path: ['metrics', { name: 'NEW_CUSTOMERS' }, 'description'], value: 'First orders', provenance: { source: 'llm', confidence: 'guess' } })]);
    expect(filled[0]).not.toHaveProperty('before');

    const current = stored();
    current.semanticYaml = current.semanticYaml.replace('name: NEW_CUSTOMERS', 'name: NEW_CUSTOMERS\n    description: Ours');
    expect(refreshChanges(finishDraft(working(metadata(), suggestions), '', DRAFTED_AT), current).changes).toEqual([]);
  });

  it("points a new metric at the config's name for its cube", () => {
    const meta = metadata();
    meta.semanticViews[0].metrics.push({ name: 'REFUNDS', table: 'ORDERS', dataType: 'NUMBER', comment: null, expression: 'SUM(refund)' });
    const current = stored();
    current.semanticYaml = current.semanticYaml.replaceAll('ANALYTICS.MARTS.SV_REVENUE', 'SV_REVENUE');
    const { changes } = refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), current);
    expect(changes).toEqual([expect.objectContaining({ label: 'New metric REFUNDS', value: expect.objectContaining({ cube: 'SV_REVENUE' }) })]);
  });

  it('proposes a routing rule only for a table no current rule prefers', () => {
    const suggestions = {
      ...SUGGESTIONS,
      routingRules: [
        { when: 'orders, reworded', prefer: 'MARTS.FCT_ORDERS' },
        { when: 'rentals', prefer: 'FCT_RENTALS' },
      ],
    };
    const { changes } = refreshChanges(finishDraft(working(metadata(), suggestions), '', DRAFTED_AT), stored());
    expect(labels(changes)).toEqual(['Routing rule: for "rentals", prefer MARTS.FCT_RENTALS']);
  });

  it("proposes a view named like a cube of another schema as a new cube, not as changes to that cube", () => {
    const meta = metadata();
    meta.semanticViews.push({ ...structuredClone(meta.semanticViews[0]), schema: 'REPORTING', comment: 'Reporting revenue', metrics: [] });
    const { changes } = refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), stored());
    expect(labels(changes.filter((c) => c.group !== 'catalog'))).toEqual(['New cube ANALYTICS.REPORTING.SV_REVENUE']);
  });

  it('proposes a routing rule for a table of another schema with the same name as one a current rule prefers', () => {
    const current = stored();
    current.semanticYaml = current.semanticYaml.replace('prefer: MARTS.FCT_ORDERS', 'prefer: SUPPORT.FCT_ORDERS');
    const { changes } = refreshChanges(finishDraft(working(), '', DRAFTED_AT), current);
    expect(labels(changes)).toEqual(['Routing rule: for "order questions", prefer MARTS.FCT_ORDERS']);
  });

  it('proposes new catalog entries: an answer-surface schema, a join and a dbt layer', () => {
    const meta = metadata();
    meta.schemas.push({ name: 'REPORTING', comment: null });
    meta.semanticViews.push({ ...structuredClone(meta.semanticViews[0]), schema: 'REPORTING', name: 'SV_FINANCE', metrics: [], dimensions: [] });
    const current = stored();
    current.orgYaml = current.orgYaml.replace(/ {2}joins:\n(?: {4}.*\n)+/, '').replace(/ {2}dbtOnlyLayers:\n(?: {4}.*\n)+/, '');
    const { changes } = refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), current);
    expect(labels(changes.filter((c) => c.group === 'catalog'))).toEqual([
      'New answer-surface schema REPORTING',
      'dbt-only layer int_',
      'New join fct_orders.customer_id → dim_customers.customer_id',
    ]);
  });
});

describe('refreshChanges, dbt descriptions', () => {
  it("syncs a product table's description from its dbt model, showing the current one", () => {
    const current = stored();
    current.semanticYaml += 'productTables:\n  - name: fct_rentals\n    description: rentals (ours)\n  - name: dim_products\n    description: Bikes and accessories\n';
    const docs = structuredClone(manifest);
    docs.models.push(
      { id: 'model.p.fct_rentals', name: 'fct_rentals', relation: 'fct_rentals', database: 'analytics', schema: 'marts', materialized: 'table', description: 'One row per rental', folders: ['marts'], path: null, dependsOn: [], parents: [], columns: [] },
      { id: 'model.p.dim_products', name: 'dim_products', relation: 'dim_products', database: 'analytics', schema: 'marts', materialized: 'table', description: 'Bikes and accessories', folders: ['marts'], path: null, dependsOn: [], parents: [], columns: [] },
    );
    const { changes } = refreshChanges(finishDraft(working(), '', DRAFTED_AT), current, docs);
    expect(changes).toEqual([
      expect.objectContaining({
        group: 'descriptions',
        path: ['productTables', { name: 'fct_rentals' }, 'description'],
        before: 'rentals (ours)',
        value: 'One row per rental',
        provenance: { source: 'dbt_manifest', confidence: 'high', note: 'dbt docs of model fct_rentals' },
      }),
    ]);
    const merged = mergeRefresh(current, changes, ids(changes));
    expect(merged.ok && parse(merged.files.semanticYaml).productTables[0].description).toBe('One row per rental');
  });

  it("syncs a qualified product table from the model in its schema, not another schema's of the same name", () => {
    const current = stored();
    current.semanticYaml += 'productTables:\n  - name: MARTS.FCT_RENTALS\n    description: rentals (ours)\n';
    const docs = structuredClone(manifest);
    docs.models.push(
      { id: 'model.p.stg_rentals', name: 'stg_rentals', relation: 'fct_rentals', database: 'analytics', schema: 'staging', materialized: 'view', description: 'Raw rentals', folders: ['staging'], path: null, dependsOn: [], parents: [], columns: [] },
      { id: 'model.p.fct_rentals', name: 'fct_rentals', relation: 'fct_rentals', database: 'analytics', schema: 'marts', materialized: 'table', description: 'One row per rental', folders: ['marts'], path: null, dependsOn: [], parents: [], columns: [] },
    );
    const { changes } = refreshChanges(finishDraft(working(), '', DRAFTED_AT), current, docs);
    expect(changes).toEqual([expect.objectContaining({ path: ['productTables', { name: 'MARTS.FCT_RENTALS' }, 'description'], value: 'One row per rental' })]);
  });

  it("proposes a metric's dbt description in place of the config's when the warehouse has none", () => {
    const docs = structuredClone(manifest);
    docs.metrics.push({ name: 'new_customers', label: null, description: 'First-time buyers', type: 'simple' });
    const current = stored();
    current.semanticYaml = current.semanticYaml.replace('name: NEW_CUSTOMERS', 'name: NEW_CUSTOMERS\n    description: New ones');
    const draft = draftFromMetadata(metadata(), docs);
    applySuggestions(draft, structuredClone(SUGGESTIONS));
    const { changes } = refreshChanges(finishDraft(draft, '', DRAFTED_AT), current, docs);
    expect(changes).toEqual([
      expect.objectContaining({ path: ['metrics', { name: 'NEW_CUSTOMERS' }, 'description'], before: 'New ones', value: 'First-time buyers', provenance: expect.objectContaining({ source: 'dbt_manifest' }) }),
    ]);
  });
});

describe('mergeRefresh', () => {
  const rentals = () => refreshChanges(finishDraft(working(withRentals()), '', DRAFTED_AT), stored()).changes;

  it("writes the accepted changes into the current files, keeping comments, and leaves an untouched file byte for byte", () => {
    const changes = rentals();
    // Spacing a reprint would normalise.
    const current = { ...stored(), orgYaml: stored().orgYaml.replace('displayName: Acme', 'displayName:   Acme') };
    const merged = mergeRefresh(current, changes, ids(changes));
    expect(merged).toMatchObject({ ok: true, changed: true });
    if (!merged.ok) return;
    expect(merged.files.orgYaml).toBe(current.orgYaml);
    expect(merged.files.knowledgeMd).toBe('# Acme\n');
    expect(merged.files.semanticYaml.startsWith('# Curated by the data team\n')).toBe(true);
    const semantic = parse(merged.files.semanticYaml);
    expect(semantic.cubes.map((c: { name: string }) => c.name)).toEqual(['ANALYTICS.MARTS.SV_REVENUE', 'ANALYTICS.MARTS.SV_RENTALS']);
    expect(semantic.metrics.at(-1)).toMatchObject({ name: 'RENTALS_COUNT', cube: 'ANALYTICS.MARTS.SV_RENTALS' });
    expect(() => parseOrgConfigFiles(merged.files)).not.toThrow();
  });

  it('writes only the accepted changes, in draft order whatever order they are sent in', () => {
    const meta = withRentals();
    meta.semanticViews[1].metrics.push({ name: 'RENTAL_MINUTES', table: 'RENTALS', dataType: 'NUMBER', comment: null, expression: 'SUM(minutes)' });
    const changes = refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), stored()).changes;
    expect(labels(changes)).toEqual(['New cube ANALYTICS.MARTS.SV_RENTALS', 'New metric RENTALS_COUNT', 'New metric RENTAL_MINUTES']);
    const inOrder = mergeRefresh(stored(), changes, ids(changes));
    const reversed = mergeRefresh(stored(), changes, ids(changes).reverse());
    expect(reversed.ok && inOrder.ok && reversed.files.semanticYaml).toBe(inOrder.ok && inOrder.files.semanticYaml);
    const cubeOnly = mergeRefresh(stored(), changes, [changes[0].id]);
    expect(cubeOnly.ok && parse(cubeOnly.files.semanticYaml).metrics.some((m: { name: string }) => m.name === 'RENTALS_COUNT')).toBe(false);
  });

  it('places an issue on the change that caused it: a metric whose new cube was rejected', () => {
    const changes = rentals();
    const merged = mergeRefresh(stored(), changes, [changes[1].id]);
    expect(merged).toEqual({ ok: false, issues: [expect.objectContaining({ section: changes[1].id, path: 'metrics[4].cube', message: expect.stringMatching(/is not a declared cube/) })] });
  });

  it('refuses a change whose target is gone, and an id the draft does not have', () => {
    const meta = metadata();
    meta.semanticViews[0].dimensions.push({ name: 'STORE', table: 'ORDERS', dataType: 'TEXT', comment: 'Order store', expression: 'orders.store' });
    const changes = refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), stored()).changes;
    const current = stored();
    current.semanticYaml = current.semanticYaml.replaceAll('ANALYTICS.MARTS.SV_REVENUE', 'ANALYTICS.MARTS.SV_SALES');
    expect(mergeRefresh(current, changes, ids(changes))).toEqual({
      ok: false,
      issues: [expect.objectContaining({ section: changes[0].id, message: 'What this change edits is no longer in the config' })],
    });
    expect(mergeRefresh(stored(), changes, ['nope'])).toEqual({ ok: false, issues: [expect.objectContaining({ section: 'nope', message: 'Not a change of this draft' })] });
  });

  it("keeps the comment on a description it replaces", () => {
    const meta = metadata();
    meta.semanticViews[0].metrics[0].comment = 'Order amount before refunds and discounts';
    const changes = refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), stored()).changes;
    const current = stored();
    current.semanticYaml = current.semanticYaml.replace('description: Order amount before refunds', 'description: Order amount before refunds # finance-approved wording');
    const merged = mergeRefresh(current, changes, ids(changes));
    if (!merged.ok) throw new Error('expected a merge');
    expect(merged.files.semanticYaml).toContain('description: Order amount before refunds and discounts # finance-approved wording');
  });

  it('turns an empty flow list into a block list when adding an item to it, keeping its comment', () => {
    const [cube] = rentals();
    const merged = mergeRefresh({ orgYaml: '', semanticYaml: 'cubes: [] # none yet\n', knowledgeMd: '' }, [cube], [cube.id]);
    if (!merged.ok) throw new Error('expected a merge');
    expect(merged.files.semanticYaml).toMatch(/^cubes:\n {2}- name: ANALYTICS\.MARTS\.SV_RENTALS\n/);
    expect(merged.files.semanticYaml).toContain('# none yet');
  });

  it('reports nothing changed when every accepted change is already in the config', () => {
    const changes = rentals();
    const first = mergeRefresh(stored(), changes, ids(changes));
    if (!first.ok) throw new Error('expected a merge');
    expect(mergeRefresh(first.files, changes, ids(changes))).toMatchObject({ ok: true, changed: false });
  });
});

describe('pendingChanges', () => {
  it('leaves out the changes the config holds already', () => {
    const changes = refreshChanges(finishDraft(working(withRentals()), '', DRAFTED_AT), stored()).changes;
    const withCube = mergeRefresh(stored(), changes, [changes[0].id]);
    if (!withCube.ok) throw new Error('expected a merge');
    expect(ids(pendingChanges(changes, withCube.files))).toEqual([changes[1].id]);
  });

  it("drops the LLM's description once the config has one", () => {
    const suggestions = { ...SUGGESTIONS, metrics: [...SUGGESTIONS.metrics, { name: 'NEW_CUSTOMERS', description: 'First orders' }] };
    const changes = refreshChanges(finishDraft(working(metadata(), suggestions), '', DRAFTED_AT), stored()).changes;
    expect(labels(changes)).toEqual(['Description of metric NEW_CUSTOMERS']);
    const current = stored();
    current.semanticYaml = current.semanticYaml.replace('name: NEW_CUSTOMERS', 'name: NEW_CUSTOMERS\n    description: Ours, curated');
    expect(pendingChanges(changes, current)).toEqual([]);
  });

  it("shows a warehouse description change against the config's description now", () => {
    const meta = metadata();
    meta.semanticViews[0].metrics[0].comment = 'Order amount before refunds and discounts';
    const changes = refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), stored()).changes;
    const current = stored();
    current.semanticYaml = current.semanticYaml.replace('description: Order amount before refunds', 'description: Gross, curated');
    expect(pendingChanges(changes, current)).toEqual([expect.objectContaining({ id: changes[0].id, before: 'Gross, curated', value: 'Order amount before refunds and discounts' })]);
  });

  it('leaves out a join the config has meanwhile with its ends written in another case', () => {
    const current = stored();
    current.orgYaml = current.orgYaml.replace(/ {2}joins:\n(?: {4}.*\n)+/, '');
    const join = refreshChanges(finishDraft(working(), '', DRAFTED_AT), current).changes.find((c) => c.label.startsWith('New join'))!;
    const value = join.value as { from: string; to: string };
    const merged = mergeRefresh(current, [{ ...join, value: { from: value.from.toUpperCase(), to: value.to.toUpperCase() } }], [join.id]);
    if (!merged.ok) throw new Error('expected a merge');
    expect(pendingChanges([join], merged.files)).toEqual([]);
  });

  it('leaves out a new cube the config has meanwhile under its unqualified name', () => {
    const [cube] = refreshChanges(finishDraft(working(withRentals()), '', DRAFTED_AT), stored()).changes;
    const merged = mergeRefresh(stored(), [{ ...cube, value: { ...(cube.value as object), name: 'SV_RENTALS' } }], [cube.id]);
    if (!merged.ok) throw new Error('expected a merge');
    expect(pendingChanges([cube], merged.files)).toEqual([]);
  });

  it('leaves out an answer surface once the config has one of its own', () => {
    const empty = stored();
    empty.orgYaml = empty.orgYaml.replace(/ {2}answerSurface:\n(?: {4}.*\n)+/, '');
    const surface = refreshChanges(finishDraft(working(), '', DRAFTED_AT), empty).changes.find((c) => c.label.startsWith('Answer surface'))!;
    const curated = stored();
    curated.orgYaml = curated.orgYaml.replace('      - MARTS\n', '      - MARTS\n      - FINANCE_CURATED\n');
    expect(pendingChanges([surface], curated)).toEqual([]);
  });

  it('leaves out a calendar table once the config names one of its own', () => {
    const empty = stored();
    empty.orgYaml = empty.orgYaml.replace(/ {2}calendarTable: .*\n/, '');
    const calendar = refreshChanges(finishDraft(working(), '', DRAFTED_AT), empty).changes.find((c) => c.label.startsWith('Calendar table'))!;
    const curated = stored();
    curated.orgYaml = curated.orgYaml.replace(/calendarTable: .*\n/, 'calendarTable: ANALYTICS.FINANCE.DIM_FISCAL_DATE\n');
    expect(pendingChanges([calendar], curated)).toEqual([]);
  });

  it('leaves out a routing rule for a table a rule worded otherwise now prefers', () => {
    const suggestions = { ...SUGGESTIONS, routingRules: [{ when: 'rentals', prefer: 'FCT_RENTALS' }] };
    const [rule] = refreshChanges(finishDraft(working(metadata(), suggestions), '', DRAFTED_AT), stored()).changes;
    expect(rule.group).toBe('routingRules');
    const merged = mergeRefresh(stored(), [{ ...rule, value: { ...(rule.value as object), when: 'rental questions, by hand' } }], [rule.id]);
    if (!merged.ok) throw new Error('expected a merge');
    expect(pendingChanges([rule], merged.files)).toEqual([]);
  });
});

describe('dismissed changes', () => {
  const rentals = () => refreshChanges(finishDraft(working(withRentals()), '', DRAFTED_AT), stored()).changes;
  /** A description change: the warehouse comment of GROSS_REVENUE now differs from the config's. */
  const descriptionChange = (comment: string) => {
    const meta = metadata();
    meta.semanticViews[0].metrics[0].comment = comment;
    return refreshChanges(finishDraft(working(meta), '', DRAFTED_AT), stored()).changes;
  };

  it("remembers left-out changes in org.yaml's onboarding.dismissedChanges, keeping its comments", () => {
    const [cube] = rentals();
    const files = dismissChanges(stored(), [cube]);
    expect(files.orgYaml.startsWith('# Acme config\norg:\n  displayName: Acme # ours\n')).toBe(true);
    expect(files.semanticYaml).toBe(stored().semanticYaml);
    expect(dismissedChanges(files.orgYaml)).toEqual([{ id: cube.id, label: 'New cube ANALYTICS.MARTS.SV_RENTALS' }]);
    expect(() => parseOrgConfigFiles(files)).not.toThrow();
  });

  it('keeps the value of a dismissed description change', () => {
    const [change] = descriptionChange('Order amount before refunds and discounts');
    expect(dismissedChanges(dismissChanges(stored(), [change]).orgYaml)).toEqual([{ id: change.id, label: change.label, value: 'Order amount before refunds and discounts' }]);
  });

  it('replaces an earlier dismissal of another value at the same place', () => {
    const [first] = descriptionChange('Order amount before refunds and discounts');
    const [second] = descriptionChange('Order amount, gross');
    const once = dismissChanges(stored(), [first]);
    expect(dismissedChanges(dismissChanges(once, [second]).orgYaml)).toEqual([{ id: second.id, label: second.label, value: 'Order amount, gross' }]);
  });

  it('leaves the files as they are when every change is dismissed already', () => {
    const changes = rentals();
    const once = dismissChanges(stored(), changes);
    expect(dismissChanges(once, changes)).toBe(once);
  });

  it('reads no dismissals from an org.yaml whose onboarding section does not validate', () => {
    expect(dismissedChanges('onboarding:\n  dismissedChanges: not-a-list\n')).toEqual([]);
  });

  it('reads no dismissals from an org.yaml that does not parse', () => {
    expect(dismissedChanges('onboarding: [\n')).toEqual([]);
  });

  it('brings back only the dismissed changes asked for', () => {
    const changes = rentals();
    const dismissed = dismissChanges(stored(), changes);
    expect(dismissedChanges(bringBackChanges(dismissed.orgYaml, new Set([changes[0].id]))).map((d) => d.id)).toEqual([changes[1].id]);
  });

  it('drops the onboarding section once the last dismissal is brought back, keeping comments', () => {
    const changes = rentals();
    const none = bringBackChanges(dismissChanges(stored(), changes).orgYaml, new Set(ids(changes)));
    expect(parse(none).onboarding).toBeUndefined();
    expect(none.startsWith('# Acme config\n')).toBe(true);
  });

  it('leaves dismissed changes out of a review', () => {
    const changes = rentals();
    expect(ids(pendingChanges(changes, dismissChanges(stored(), [changes[1]])))).toEqual([changes[0].id]);
  });

  it('proposes a dismissed change again in a review once it is brought back', () => {
    const changes = rentals();
    const dismissed = dismissChanges(stored(), [changes[1]]);
    const back = { ...dismissed, orgYaml: bringBackChanges(dismissed.orgYaml, new Set([changes[1].id])) };
    expect(ids(pendingChanges(changes, back))).toEqual(ids(changes));
  });

  it('proposes a description again when its value differs from the one dismissed', () => {
    const [first] = descriptionChange('Order amount before refunds and discounts');
    const [second] = descriptionChange('Order amount, gross');
    const dismissed = dismissChanges(stored(), [first]);
    expect(pendingChanges([first], dismissed)).toEqual([]);
    expect(ids(pendingChanges([second], dismissed))).toEqual([second.id]);
  });

  /** A change whose id ends in a space, as a quoted warehouse name can. */
  const spaced = () => {
    const [cube] = rentals();
    return { ...cube, id: `${cube.id} ` };
  };

  it('leaves out a dismissed change whose id ends in a space', () => {
    const change = spaced();
    expect(pendingChanges([change], dismissChanges(stored(), [change]))).toEqual([]);
  });

  it('brings back a dismissed change whose id ends in a space, by the id it lists', () => {
    const change = spaced();
    const dismissed = dismissChanges(stored(), [change]);
    const [listed] = dismissedChanges(dismissed.orgYaml);
    expect(listed.id).toBe(change.id);
    expect(parse(bringBackChanges(dismissed.orgYaml, new Set([listed.id]))).onboarding).toBeUndefined();
  });

  /** The routing rule a run drafts for FCT_RENTALS, in that run's wording. */
  const rentalsRule = (when: string) =>
    refreshChanges(finishDraft(working(metadata(), { ...SUGGESTIONS, routingRules: [{ when, prefer: 'FCT_RENTALS' }] }), '', DRAFTED_AT), stored()).changes;

  it('leaves out a dismissed routing rule that a later run words afresh', () => {
    const [first] = rentalsRule('rentals');
    const [again] = rentalsRule('rental questions');
    expect(again.id).not.toBe(first.id);
    expect(pendingChanges([again], dismissChanges(stored(), [first]))).toEqual([]);
  });

  it('does not remember a routing rule worded afresh a second time', () => {
    const once = dismissChanges(stored(), rentalsRule('rentals'));
    expect(dismissChanges(once, rentalsRule('rental questions'))).toBe(once);
  });

  it('proposes a routing rule for another table though one was dismissed', () => {
    const [rentals] = rentalsRule('rentals');
    const other = { ...rentals, id: 'semantic.yaml:routingRules+FCT_ORDER_ITEMS:line items', value: { when: 'line items', prefer: 'FCT_ORDER_ITEMS' } };
    expect(ids(pendingChanges([other], dismissChanges(stored(), [rentals])))).toEqual([other.id]);
  });

  /** The description the LLM drafts to fill NEW_CUSTOMERS' gap, in that run's wording. */
  const llmDescription = (description: string) =>
    refreshChanges(finishDraft(working(metadata(), { ...SUGGESTIONS, metrics: [...SUGGESTIONS.metrics, { name: 'NEW_CUSTOMERS', description }] }), '', DRAFTED_AT), stored())
      .changes;

  it('leaves out a dismissed LLM-filled description that a later run words afresh', () => {
    const [first] = llmDescription('First orders');
    const [again] = llmDescription('Customers placing their first order');
    expect(again.id).toBe(first.id);
    expect(pendingChanges([again], dismissChanges(stored(), [first]))).toEqual([]);
  });

  it('proposes a description from metadata where an LLM-filled one was dismissed', () => {
    const [llm] = llmDescription('First orders');
    const fromDbt: RefreshChange = { ...llm, value: 'Customers with a first order', provenance: { source: 'dbt_manifest', confidence: 'high' } };
    expect(ids(pendingChanges([fromDbt], dismissChanges(stored(), [llm])))).toEqual([fromDbt.id]);
  });

  it('leaves dismissed changes out of a new refresh, saying so', () => {
    const [cube, metric] = rentals();
    const current = dismissChanges(stored(), [metric]);
    const result = finishRefresh(working(withRentals()), current, DRAFTED_AT);
    expect(ids(result.annotations.changes!)).toEqual([cube.id]);
    expect(result.annotations.notes).toContain('1 change you dismissed earlier is not proposed again; bring it back under Dismissed proposals.');
  });
});

describe('finishRefresh', () => {
  it('stores the current files with every change in, valid, and the changes', () => {
    const result = finishRefresh(working(withRentals()), stored(), DRAFTED_AT);
    expect(labels(result.annotations.changes!)).toEqual(['New cube ANALYTICS.MARTS.SV_RENTALS', 'New metric RENTALS_COUNT']);
    expect(() => parseOrgConfigFiles(result.files)).not.toThrow();
    expect(result.files.orgYaml).toBe(stored().orgYaml);
    expect(result.annotations.items).toEqual([]);
    expect(result.annotations.notes).toContain('A refresh leaves knowledge.md and the starter questions as they are.');
  });

  it('leaves out a change that would not validate and the ones depending on it, saying why', () => {
    const current = stored();
    // A second primary cube is invalid: the drafted one can't be added beside it once it is marked primary.
    current.semanticYaml = current.semanticYaml.replace('  - name: ANALYTICS.MARTS.SV_REVENUE\n', '  - name: ANALYTICS.MARTS.SV_REVENUE\n    primary: true\n');
    const meta = withRentals();
    const draft = working(meta);
    draft.semantic.cubes!.find((c) => c.name.endsWith('SV_RENTALS'))!.primary = true;
    const result = finishRefresh(draft, current, DRAFTED_AT);
    // Its metric goes too: it names the cube left out.
    expect(result.annotations.changes).toEqual([]);
    expect(result.annotations.dropped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ item: 'New cube ANALYTICS.MARTS.SV_RENTALS', reason: expect.stringMatching(/at most one cube can be primary/) }),
        expect.objectContaining({ item: 'New metric RENTALS_COUNT', reason: expect.stringMatching(/is not a declared cube/) }),
      ]),
    );
  });

  it('says so when there is nothing new', () => {
    const result = finishRefresh(working(), stored(), DRAFTED_AT);
    expect(result.annotations.changes).toEqual([]);
    expect(result.annotations.notes).toEqual(expect.arrayContaining([expect.stringMatching(/^Nothing new/)]));
  });
});
