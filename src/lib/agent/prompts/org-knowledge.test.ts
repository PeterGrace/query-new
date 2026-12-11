import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { KNOWLEDGE_MAX_CHARS, type OrgConfig } from '@/lib/org-config/schema';
import { builderSystemPrompt } from '../builder-prompt';
import { certificationReviewSystemPrompt } from '../certification-prompt';
import { dashboardDrilldownSystemPrompt, dashboardSystemPrompt } from '../dashboard-prompt';
import { digest, reusableSnapshot } from '../zidane/prompt-freeze';
import { analyticsSystemPrompt } from './chat';
import { orgKnowledgeSection } from './org-knowledge';
import type { PromptConfig } from './types';
import { ALL_CONNECTOR_TYPES } from '../connectors/registry';

// The build's pack connectors are a neutral pack's (example-db), whatever pack it compiles in.
vi.mock('@org-pack/connectors', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('@org-pack/connector-prompts', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('#org-pack/connector-config', () => import('@/lib/org-config/__fixtures__/example-pack'));

const root = new URL('../../../../', import.meta.url);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, root)), 'utf8');

const HEADING = '## Organization knowledge';

const withKnowledge = (knowledgeMd: string) => parseOrgConfigFiles({ knowledgeMd });

const prompts = (cfg: PromptConfig) => ({
  chat: analyticsSystemPrompt(cfg, ALL_CONNECTOR_TYPES),
  drilldown: dashboardDrilldownSystemPrompt(cfg, ALL_CONNECTOR_TYPES),
  dashboard: dashboardSystemPrompt(cfg, ALL_CONNECTOR_TYPES),
  certification: certificationReviewSystemPrompt(cfg, ALL_CONNECTOR_TYPES),
  builder: builderSystemPrompt(cfg),
});

describe('orgKnowledgeSection', () => {
  it.each([
    ['nothing saved and no pack', undefined],
    ['a saved config with no knowledge.md', withKnowledge('')],
    ['knowledge.md with only whitespace', withKnowledge('\n  \n')],
    ['knowledge.md with only comments', withKnowledge('<!-- notes for editors -->\n<!--\nmore\n-->\n')],
  ])('is left out with %s, and no prompt has the heading or a gap', (_, cfg) => {
    expect(orgKnowledgeSection(cfg)).toBe('');
    const all = prompts(cfg);
    for (const [mode, prompt] of Object.entries(all)) expect(prompt, mode).not.toContain(HEADING);
    // The modes that would carry it (the builder prompt has a gap of its own).
    for (const mode of ['chat', 'drilldown', 'dashboard'] as const) expect(all[mode], mode).not.toMatch(/\n\n\n/);
  });

  it('renders knowledge.md under the heading, trimmed and without HTML comments', () => {
    const cfg = withKnowledge('<!-- maintainer note -->\n\n### Fiscal year\n\nStarts on Feb 1. <!-- inline -->\n\n');
    expect(orgKnowledgeSection(cfg)).toBe(`${HEADING}\n\n### Fiscal year\n\nStarts on Feb 1.`);
  });

  it('caps what it renders even if the config skipped the save-time limit', () => {
    const cfg = { ...withKnowledge(''), knowledge: 'x'.repeat(KNOWLEDGE_MAX_CHARS + 500) } as OrgConfig;
    expect(orgKnowledgeSection(cfg)).toBe(`${HEADING}\n\n${'x'.repeat(KNOWLEDGE_MAX_CHARS)}`);
  });

  it('chat, drill-down and dashboard carry it verbatim; certification and the builder do not', () => {
    const cfg = withKnowledge('Fiscal year starts on Feb 1.');
    const section = orgKnowledgeSection(cfg);
    const all = prompts(cfg);
    for (const mode of ['chat', 'drilldown', 'dashboard'] as const) expect(all[mode], mode).toContain(section);
    for (const mode of ['certification', 'builder'] as const) expect(all[mode], mode).not.toContain(HEADING);
  });

  it('comes before the data knowledge in chat and in the dashboard\'s shared part', () => {
    const { chat, dashboard } = prompts(withKnowledge('Fiscal year starts on Feb 1.'));
    expect(chat.indexOf(HEADING)).toBeLessThan(chat.indexOf('## Data Exploration Guidelines:'));
    expect(dashboard.indexOf('# DATA KNOWLEDGE SHARED WITH CHAT')).toBeLessThan(dashboard.indexOf(HEADING));
    expect(dashboard.indexOf(HEADING)).toBeLessThan(dashboard.indexOf('## Data Exploration Guidelines:'));
  });
});

describe('a pack\'s own facts', () => {
  // The neutral Example Co fixture pack's knowledge.md.
  const EXAMPLE = 'src/lib/org-config/__fixtures__/packs/example/';
  const FACTS = ["Example Co's fiscal year matches the calendar year.", 'All amounts are US dollars.'];
  const pack = parseOrgConfigFiles({
    orgYaml: read(`${EXAMPLE}org.yaml`),
    semanticYaml: read(`${EXAMPLE}semantic.yaml`),
    knowledgeMd: read(`${EXAMPLE}knowledge.md`),
  });

  it('come from the pack\'s knowledge.md, once each, in chat', () => {
    const section = orgKnowledgeSection(pack);
    const chat = analyticsSystemPrompt(pack, ALL_CONNECTOR_TYPES);
    for (const fact of FACTS) {
      expect(section).toContain(fact);
      expect(chat.split(fact).length - 1, fact).toBe(1);
    }
    expect(section).not.toContain('<!--');
    // Its HTML comment is left out.
    expect(chat).not.toContain('neutral fixture pack');
  });

  it.each([
    ['nothing saved and no pack', undefined],
    ['another org\'s knowledge', withKnowledge('Fiscal year starts on Feb 1.')],
  ])('are in no prompt with %s', (_, cfg) => {
    for (const [mode, prompt] of Object.entries(prompts(cfg))) {
      for (const literal of FACTS) {
        expect(prompt, mode).not.toContain(literal);
      }
    }
  });
});

describe('prompt freeze', () => {
  // knowledge.md renders into the base the freeze digests, so saving it
  // recaptures every session's snapshot on its next run.
  it('a knowledge save is a new base digest, so frozen snapshots are recaptured', () => {
    const before = analyticsSystemPrompt(withKnowledge('Fiscal year starts on Feb 1.'), ALL_CONNECTOR_TYPES);
    const snapshot = { system: before, digests: { base: digest(before) } };
    expect(reusableSnapshot(snapshot, { base: analyticsSystemPrompt(withKnowledge('Fiscal year starts on Feb 1.'), ALL_CONNECTOR_TYPES), sections: [] })).toBe(snapshot);

    const after = dashboardSystemPrompt(withKnowledge('Fiscal year starts on Mar 1.'), ALL_CONNECTOR_TYPES);
    expect(digest(after)).not.toBe(digest(dashboardSystemPrompt(withKnowledge('Fiscal year starts on Feb 1.'), ALL_CONNECTOR_TYPES)));
    expect(reusableSnapshot(snapshot, { base: analyticsSystemPrompt(withKnowledge('Fiscal year starts on Mar 1.'), ALL_CONNECTOR_TYPES), sections: [] })).toBeUndefined();
  });
});
