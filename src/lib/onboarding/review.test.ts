import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse, parseDocument, type Node } from 'yaml';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { ACME_MANIFEST, acmeWarehouse } from './__fixtures__/acme';
import { collectWarehouseMetadata } from './collect';
import { parseDbtManifest } from './dbt-manifest';
import { applySuggestions, draftFromMetadata, finishDraft, skipsColumns, type DraftResult } from './draft';
import {
  companyDetailsFrom,
  CONFIG_SECTION,
  DETAILS_SECTION,
  draftSections,
  mergeReviewedConfig,
  type CompanyDetails,
  type DraftSection,
  type SectionDecision,
  valueText,
  withAliasesExpanded,
} from './review';

// The neutral Example Co fixture pack, with a trailing comment on a flow list
// so the merge tests can check both survive as written.
const PACK_DIR = path.join(process.cwd(), 'src/lib/org-config/__fixtures__/packs/example');
const pack = {
  orgYaml: readFileSync(path.join(PACK_DIR, 'org.yaml'), 'utf8').replace(
    'allowedEmailDomains: [example.com]\n',
    'allowedEmailDomains: [example.com] # who may sign in\n',
  ),
  semanticYaml: readFileSync(path.join(PACK_DIR, 'semantic.yaml'), 'utf8'),
  knowledgeMd: readFileSync(path.join(PACK_DIR, 'knowledge.md'), 'utf8'),
};

let draft: DraftResult;

beforeAll(async () => {
  const metadata = await collectWarehouseMetadata(acmeWarehouse().run, { skipColumnsOf: skipsColumns });
  const working = draftFromMetadata(metadata, parseDbtManifest(JSON.stringify(ACME_MANIFEST)));
  applySuggestions(working, { cubes: [], metrics: [], routingRules: [], knowledge: '# Acme\n\nRevenue is in USD.' });
  draft = finishDraft(working, '', new Date('2026-11-02T12:00:00Z'));
});

const ACME_DETAILS: CompanyDetails = { displayName: 'Acme', allowedEmailDomains: ['acme.com'], providers: [{ type: 'dev' }] };

const acceptAll = (sections: readonly DraftSection[]): Record<string, SectionDecision> =>
  Object.fromEntries(sections.map((s) => [s.id, { action: 'accept' }]));

const byId = (sections: readonly DraftSection[], id: string) => sections.find((s) => s.id === id)!;

describe('draftSections', () => {
  it("splits the draft into org.yaml's catalog, each semantic.yaml key and knowledge.md", () => {
    const sections = draftSections(draft.files, draft.annotations, null);
    const semanticKeys = Object.keys(parse(draft.files.semanticYaml));
    expect(sections.map((s) => s.id)).toEqual(['catalog', ...semanticKeys.map((k) => `semantic.${k}`), 'knowledge']);
    expect(semanticKeys).toContain('cubes');
    for (const s of sections) expect(s.current).toBeNull();

    const catalog = byId(sections, 'catalog');
    expect(Object.keys(parse(catalog.draft))).toEqual(['catalog']);
    // The drafter's "Review before applying" stamp isn't carried into the config.
    expect(catalog.draft).not.toContain('Review before applying');
    expect(parse(catalog.draft).catalog).toEqual(parse(draft.files.orgYaml).catalog);
    expect(byId(sections, 'knowledge')).toMatchObject({ file: 'knowledge.md', key: null, draft: '# Acme\n\nRevenue is in USD.\n' });
  });

  it('puts each guess on its section and leaves high-confidence items out', () => {
    const sections = draftSections(draft.files, draft.annotations, null);
    const guesses = draft.annotations.items.filter((a) => a.confidence === 'guess');
    expect(guesses.length).toBeGreaterThan(0);
    expect(sections.flatMap((s) => s.guesses)).toHaveLength(guesses.length);
    for (const s of sections) {
      for (const g of s.guesses) {
        expect(g.confidence).toBe('guess');
        expect(g.file).toBe(s.file);
        if (s.key) expect(g.path[0]).toBe(s.key);
      }
    }
    expect(byId(sections, 'knowledge').guesses).toHaveLength(1);
  });

  it("shows the current config's version of each section (Example Co pack)", () => {
    const sections = draftSections(draft.files, draft.annotations, pack);
    expect(parse(byId(sections, 'catalog').current!).catalog).toEqual(parse(pack.orgYaml).catalog);
    expect(parse(byId(sections, 'semantic.cubes').current!).cubes).toEqual(parse(pack.semanticYaml).cubes);
    expect(byId(sections, 'knowledge').current).toBe(pack.knowledgeMd);
  });

  it("expands aliases in the current config that point into another key's anchor", () => {
    const semanticYaml = 'cubes:\n  - name: &revenue ANALYTICS.MARTS.SV_REVENUE # the one\nroutingRules:\n  - when: revenue\n    use: *revenue\n';
    const draftFiles = { orgYaml: '', semanticYaml: 'routingRules:\n  - when: churn\n    use: ANALYTICS.MARTS.SV_CHURN\n', knowledgeMd: '' };
    const [rules] = draftSections(draftFiles, null, { orgYaml: '', semanticYaml, knowledgeMd: '' });
    expect(rules.current).toBe('routingRules:\n  - when: revenue\n    use: ANALYTICS.MARTS.SV_REVENUE # the one\n');

    // An alias that can't be resolved leaves the section without a current version rather than failing the review.
    const [selfRef] = draftSections(draftFiles, null, { orgYaml: '', semanticYaml: 'routingRules: &rules [*rules]\n', knowledgeMd: '' });
    expect(selfRef.current).toBeNull();
  });

  it('offers no section for what the draft left empty', () => {
    const sections = draftSections({ orgYaml: 'catalog: {}\n', semanticYaml: 'cubes:\n  - name: A.B.C\n', knowledgeMd: '' }, null, null);
    expect(sections.map((s) => s.id)).toEqual(['semantic.cubes']);
  });
});

describe('companyDetailsFrom', () => {
  it("reads a pack's company details (Example Co)", () => {
    expect(companyDetailsFrom(pack.orgYaml)).toEqual({
      displayName: 'Example Co',
      allowedEmailDomains: ['example.com'],
      providers: [{ type: 'trusted-header', emailHeader: 'X-Auth-Request-Email' }],
    });
  });

  it('is empty when nothing is set or the YAML is unreadable', () => {
    const empty = { displayName: '', allowedEmailDomains: [], providers: [] };
    expect(companyDetailsFrom('')).toEqual(empty);
    expect(companyDetailsFrom('org: [\n')).toEqual(empty);
  });
});

describe('mergeReviewedConfig', () => {
  it('writes a first version from the company details and the kept sections only', () => {
    const sections = draftSections(draft.files, draft.annotations, null);
    const decisions = { ...acceptAll(sections), knowledge: { action: 'reject' } as const };
    const result = mergeReviewedConfig(null, sections, decisions, ACME_DETAILS);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.changed).toBe(true);
    expect(result.files.knowledgeMd).toBe('');
    const org = parse(result.files.orgYaml);
    expect(Object.keys(org)).toEqual(['catalog', 'org', 'auth']);
    expect(org.org).toEqual({ displayName: 'Acme', allowedEmailDomains: ['acme.com'] });
    expect(org.auth).toEqual({ providers: [{ type: 'dev' }] });
    expect(parse(result.files.semanticYaml)).toEqual(parse(draft.files.semanticYaml));
    expect(result.config.org.org.displayName).toBe('Acme');
  });

  it('replaces only the accepted sections of a pack (Example Co) and keeps the rest as written', () => {
    const sections = draftSections(draft.files, draft.annotations, pack);
    const decisions: Record<string, SectionDecision> = Object.fromEntries(sections.map((s) => [s.id, { action: 'reject' }]));
    decisions.catalog = { action: 'accept' };
    decisions['semantic.cubes'] = { action: 'accept' };
    const result = mergeReviewedConfig(pack, sections, decisions, companyDetailsFrom(pack.orgYaml));
    if (!result.ok) throw new Error(JSON.stringify(result.issues));

    expect(result.files.knowledgeMd).toBe(pack.knowledgeMd);
    const org = parse(result.files.orgYaml);
    const { catalog, ...keptOrg } = org;
    const { catalog: _packCatalog, ...packOrg } = parse(pack.orgYaml);
    expect(keptOrg).toEqual(packOrg);
    expect(catalog).toEqual(parse(draft.files.orgYaml).catalog);
    // Comments and flow lists outside the catalog survive, byte for byte.
    const start = pack.orgYaml.indexOf('\ncatalog:');
    expect(result.files.orgYaml.startsWith(pack.orgYaml.slice(0, start))).toBe(true);
    expect(result.files.orgYaml).toContain('allowedEmailDomains: [example.com] # who may sign in\n');

    const semantic = parse(result.files.semanticYaml);
    const { cubes, ...keptSemantic } = semantic;
    const { cubes: _packCubes, ...packSemantic } = parse(pack.semanticYaml);
    expect(keptSemantic).toEqual(packSemantic);
    expect(cubes).toEqual(parse(draft.files.semanticYaml).cubes);
  });

  it('changes nothing when every section is rejected and the details are unchanged', () => {
    const sections = draftSections(draft.files, draft.annotations, pack);
    const decisions = Object.fromEntries(sections.map((s) => [s.id, { action: 'reject' } as const]));
    const result = mergeReviewedConfig(pack, sections, decisions, companyDetailsFrom(pack.orgYaml));
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.changed).toBe(false);
    expect(result.files).toEqual(pack);
  });

  it('sets only the company details that changed', () => {
    const sections = draftSections(draft.files, draft.annotations, pack);
    const decisions = Object.fromEntries(sections.map((s) => [s.id, { action: 'reject' } as const]));
    const details = { ...companyDetailsFrom(pack.orgYaml), displayName: 'Example Co Inc.' };
    const result = mergeReviewedConfig(pack, sections, decisions, details);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.changed).toBe(true);
    expect(result.files.orgYaml).toBe(pack.orgYaml.replace('displayName: Example Co\n', 'displayName: Example Co Inc.\n'));

    const cleared = mergeReviewedConfig(pack, sections, decisions, { ...details, displayName: '  ' });
    if (!cleared.ok) throw new Error(JSON.stringify(cleared.issues));
    expect(parse(cleared.files.orgYaml).org.displayName).toBeUndefined();
  });

  it('uses the edited text of an edited section', () => {
    const sections = draftSections(draft.files, draft.annotations, null);
    const knowledge = { action: 'edit', text: '# Edited\n' } as const;
    const catalog = { action: 'edit', text: byId(sections, 'catalog').draft.replace('database: ANALYTICS', 'database: ANALYTICS_V2') } as const;
    const result = mergeReviewedConfig(null, sections, { ...acceptAll(sections), knowledge, catalog }, ACME_DETAILS);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.files.knowledgeMd).toBe('# Edited\n');
    expect(parse(result.files.orgYaml).catalog.answerSurface.database).toBe('ANALYTICS_V2');
  });

  it("refuses an edit that isn't YAML, or holds another key, on its section", () => {
    const sections = draftSections(draft.files, draft.annotations, null);
    const decisions = { ...acceptAll(sections), catalog: { action: 'edit', text: 'catalog:\n  answerSurface: [\n' } as const };
    const result = mergeReviewedConfig(null, sections, decisions, ACME_DETAILS);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([expect.objectContaining({ section: 'catalog', line: 3, message: expect.stringMatching(/^Not valid YAML/) })]);

    const other = mergeReviewedConfig(null, sections, { ...decisions, catalog: { action: 'edit', text: 'catalog: {}\nauth: {}\n' } }, ACME_DETAILS);
    expect(other).toEqual({ ok: false, issues: [expect.objectContaining({ section: 'catalog', message: 'Must hold only the "catalog:" key; found catalog, auth' })] });
  });

  it("places a schema error on the edited section, at the line of the section's own text", () => {
    const sections = draftSections(draft.files, draft.annotations, null);
    const text = 'catalog:\n  answerSurface:\n    database: ANALYTICS\n    notAField: 1\n';
    const result = mergeReviewedConfig(null, sections, { ...acceptAll(sections), catalog: { action: 'edit', text } }, ACME_DETAILS);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toContainEqual(expect.objectContaining({ section: 'catalog', file: 'org.yaml', line: 4 }));
  });

  it('places an error a rejected section causes on the section that depends on it', () => {
    const current = { orgYaml: 'org:\n  allowedEmailDomains: [acme.com]\n', semanticYaml: '', knowledgeMd: '' };
    const sections = draftSections(
      { orgYaml: '', semanticYaml: 'cubes:\n  - name: A.B.SV\nmetrics:\n  - name: M\n    cube: A.B.SV\n', knowledgeMd: '' },
      null,
      current,
    );
    const result = mergeReviewedConfig(current, sections, { 'semantic.cubes': { action: 'reject' }, 'semantic.metrics': { action: 'accept' } }, ACME_DETAILS);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual([expect.objectContaining({ section: 'semantic.metrics', path: 'metrics[0].cube', line: 3 })]);
  });

  it('puts sign-in errors on the details step and errors in the kept config on the config', () => {
    const sections = draftSections(draft.files, draft.annotations, null);
    const noDomains = mergeReviewedConfig(null, sections, acceptAll(sections), { ...ACME_DETAILS, allowedEmailDomains: [] });
    expect(noDomains).toEqual({ ok: false, issues: [expect.objectContaining({ section: DETAILS_SECTION, path: 'auth.providers[0].type' })] });

    const current = { orgYaml: 'org:\n  allowedEmailDomains: [acme.com]\nnotAKey: 1\n', semanticYaml: '', knowledgeMd: '' };
    const broken = mergeReviewedConfig(current, sections, acceptAll(sections), ACME_DETAILS);
    expect(broken).toEqual({ ok: false, issues: [expect.objectContaining({ section: CONFIG_SECTION, path: 'notAKey' })] });

    const unreadable = mergeReviewedConfig({ ...current, orgYaml: '- a list\n' }, sections, acceptAll(sections), ACME_DETAILS);
    expect(unreadable).toEqual({ ok: false, issues: [expect.objectContaining({ section: CONFIG_SECTION, file: 'org.yaml' })] });
  });

  it('asks for a decision on every section and refuses decisions on sections the draft lacks', () => {
    const sections = draftSections(draft.files, draft.annotations, null);
    const { knowledge: _left, ...decisions } = acceptAll(sections);
    const result = mergeReviewedConfig(null, sections, { ...decisions, warehouse: { action: 'accept' } }, ACME_DETAILS);
    expect(result).toEqual({
      ok: false,
      issues: [
        expect.objectContaining({ section: 'warehouse', message: 'Not a section of this draft' }),
        expect.objectContaining({ section: 'knowledge', message: 'Accept, edit or reject this section' }),
      ],
    });
  });

  it('reports a kept part of the current config that the accepted sections break', () => {
    // The pack's compositeGuidance needs a composite metric, and its routing rules
    // name METRIC_MRR / METRIC_ARR; the drafted metrics have neither.
    const sections = draftSections(draft.files, draft.annotations, pack);
    const result = mergeReviewedConfig(pack, sections, acceptAll(sections), companyDetailsFrom(pack.orgYaml));
    expect(result).toEqual({
      ok: false,
      issues: [
        expect.objectContaining({ section: CONFIG_SECTION, file: 'semantic.yaml', path: 'compositeGuidance' }),
        expect.objectContaining({ section: CONFIG_SECTION, file: 'semantic.yaml', path: 'routingRules[0].metrics[0]' }),
        expect.objectContaining({ section: CONFIG_SECTION, file: 'semantic.yaml', path: 'routingRules[0].metrics[1]' }),
      ],
    });
  });

  it('produces files that pass the strict validation saving runs', () => {
    const sections = draftSections(draft.files, draft.annotations, null);
    const result = mergeReviewedConfig(null, sections, acceptAll(sections), ACME_DETAILS);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(() => parseOrgConfigFiles(result.files)).not.toThrow();
  });
});

describe('org.starterQuestions', () => {
  const QUESTIONS = [
    'What was revenue last month?',
    'How many active customers do we have?',
    'Which plan grew fastest this quarter?',
    'What is our churn rate?',
    'Who are our top 10 customers by revenue?',
    'How did signups trend over the last 12 weeks?',
  ];
  // The admin's own list, commented, as a current config holds it.
  const OWN = '  # Shown on the landing page\n  starterQuestions:\n    - Own question one? # first\n    - Own question two?\n';
  const withOwn = { ...pack, orgYaml: pack.orgYaml.replace('org:\n', 'org:\n' + OWN) };
  let drafted: DraftResult;
  let carried: DraftResult;

  async function draftWithQuestions(baseOrgYaml: string) {
    const metadata = await collectWarehouseMetadata(acmeWarehouse().run, { skipColumnsOf: skipsColumns });
    const working = draftFromMetadata(metadata, parseDbtManifest(JSON.stringify(ACME_MANIFEST)));
    applySuggestions(working, { cubes: [], metrics: [], routingRules: [], knowledge: '# Acme\n', starterQuestions: QUESTIONS });
    return finishDraft(working, baseOrgYaml, new Date('2026-11-02T12:00:00Z'));
  }

  beforeAll(async () => {
    drafted = await draftWithQuestions(pack.orgYaml);
    carried = await draftWithQuestions(withOwn.orgYaml);
  });

  const rejectAll = (sections: readonly DraftSection[]): Record<string, SectionDecision> =>
    Object.fromEntries(sections.map((s) => [s.id, { action: 'reject' }]));

  it('is a section only when the draft has drafted questions, shown as a list beside the current one', () => {
    expect(draftSections(draft.files, draft.annotations, pack).map((s) => s.id)).not.toContain('org.starterQuestions');
    // The drafter kept the admin's own list rather than drafting: nothing to review.
    expect(parse(carried.files.orgYaml).org.starterQuestions).toEqual(['Own question one?', 'Own question two?']);
    expect(draftSections(carried.files, carried.annotations, withOwn).map((s) => s.id)).not.toContain('org.starterQuestions');

    const sections = draftSections(drafted.files, drafted.annotations, pack);
    expect(sections.map((s) => s.id)).toContain('org.starterQuestions');
    const section = byId(sections, 'org.starterQuestions');
    expect(section).toMatchObject({ file: 'org.yaml', key: 'starterQuestions', parent: 'org', current: null });
    expect(parse(section.draft)).toEqual(QUESTIONS);
    expect(section.draft).not.toContain('Review before applying');
    expect(section.guesses.map((g) => g.path)).toEqual(QUESTIONS.map((_, i) => ['org', 'starterQuestions', i]));

    const beside = byId(draftSections(drafted.files, drafted.annotations, withOwn), 'org.starterQuestions');
    expect(beside.current).toBe('- Own question one? # first\n- Own question two?\n');
  });

  it('accepted, writes the drafted questions into org.starterQuestions and keeps the rest of org.yaml as written', () => {
    const sections = draftSections(drafted.files, drafted.annotations, pack);
    const result = mergeReviewedConfig(pack, sections, { ...rejectAll(sections), 'org.starterQuestions': { action: 'accept' } }, companyDetailsFrom(pack.orgYaml));
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.changed).toBe(true);
    expect(result.config.org.org.starterQuestions).toEqual(QUESTIONS);
    const { starterQuestions, ...org } = parse(result.files.orgYaml).org;
    expect(starterQuestions).toEqual(QUESTIONS);
    expect(org).toEqual(parse(pack.orgYaml).org);
    for (const line of pack.orgYaml.split('\n')) expect(result.files.orgYaml).toContain(line);
    expect(result.files.semanticYaml).toBe(pack.semanticYaml);
  });

  it('rejected or not drafted, leaves the current org.starterQuestions untouched', () => {
    const sections = draftSections(drafted.files, drafted.annotations, withOwn);
    const rejected = mergeReviewedConfig(withOwn, sections, rejectAll(sections), companyDetailsFrom(withOwn.orgYaml));
    if (!rejected.ok) throw new Error(JSON.stringify(rejected.issues));
    expect(rejected.changed).toBe(false);
    expect(rejected.files.orgYaml).toBe(withOwn.orgYaml);

    const plain = draftSections(draft.files, draft.annotations, withOwn);
    const accepted = mergeReviewedConfig(withOwn, plain, { ...rejectAll(plain), catalog: { action: 'accept' } }, companyDetailsFrom(withOwn.orgYaml));
    if (!accepted.ok) throw new Error(JSON.stringify(accepted.issues));
    expect(accepted.files.orgYaml).toContain(OWN);
    expect(accepted.config.org.org.starterQuestions).toEqual(['Own question one?', 'Own question two?']);
  });

  it('reports an edited list that breaks the limits on its section, at the line of its own text', () => {
    const sections = draftSections(drafted.files, drafted.annotations, pack);
    const check = (text: string) =>
      mergeReviewedConfig(pack, sections, { ...rejectAll(sections), 'org.starterQuestions': { action: 'edit', text } }, companyDetailsFrom(pack.orgYaml));
    const nine = Array.from({ length: 9 }, (_, i) => `- Question ${i + 1}?`).join('\n') + '\n';
    expect(check(nine)).toEqual({ ok: false, issues: [expect.objectContaining({ section: 'org.starterQuestions', path: 'org.starterQuestions', line: 1 })] });
    expect(check(`- Fine?\n- ${'x'.repeat(201)}\n`)).toEqual({
      ok: false,
      issues: [expect.objectContaining({ section: 'org.starterQuestions', path: 'org.starterQuestions[1]', line: 2, message: expect.stringMatching(/200/) })],
    });
    expect(check('- Revenue?\n- revenue?\n')).toEqual({
      ok: false,
      issues: [expect.objectContaining({ section: 'org.starterQuestions', path: 'org.starterQuestions[1]', line: 2, message: expect.stringMatching(/^Duplicate/) })],
    });
    expect(check('starterQuestions:\n  - In a mapping?\n')).toEqual({
      ok: false,
      issues: [expect.objectContaining({ section: 'org.starterQuestions', message: expect.stringMatching(/^Must be a YAML list/) })],
    });

    const edited = check('- Edited question?\n');
    if (!edited.ok) throw new Error(JSON.stringify(edited.issues));
    expect(edited.config.org.org.starterQuestions).toEqual(['Edited question?']);
  });
});

describe('withAliasesExpanded', () => {
  it('resolves a nested alias to the anchor before it in the file, not the last of that name', () => {
    const source = parseDocument('a: [&t first]\nb: &s [*t]\nc: [&t second]\nd: *s\n');
    const d = source.get('d', true) as Node;
    expect(parse(valueText(withAliasesExpanded(d, source), source))).toEqual(['first']);
    expect(parse(valueText(source.get('b', true) as Node, source))).toEqual(['first']);
  });
});
