import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { builderSystemPrompt } from '../builder-prompt';
import { certificationReviewSystemPrompt } from '../certification-prompt';
import { ALL_CONNECTOR_TYPES } from '../connectors/registry';
import { dashboardDrilldownSystemPrompt, dashboardSystemPrompt } from '../dashboard-prompt';
import { digest, reusableSnapshot } from '../zidane/prompt-freeze';
import { hasCustomAccent, productName } from './branding';
import { analyticsSystemPrompt } from './chat';
import type { PromptConfig } from './types';

// The build's pack connectors are a neutral pack's (example-db), whatever pack it compiles in.
vi.mock('@org-pack/connectors', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('@org-pack/connector-prompts', () => import('@/lib/org-config/__fixtures__/example-pack'));
vi.mock('#org-pack/connector-config', () => import('@/lib/org-config/__fixtures__/example-pack'));

const root = new URL('../../../../', import.meta.url);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, root)), 'utf8');
const EXAMPLE = 'src/lib/org-config/__fixtures__/packs/example/';

// A full pack (the neutral Example Co fixture) that keeps the product's own name.
const PACK = parseOrgConfigFiles({
  orgYaml: read(`${EXAMPLE}org.yaml`).replace('  productName: Example Insights\n', '  productName: query.new\n'),
  semanticYaml: read(`${EXAMPLE}semantic.yaml`),
  knowledgeMd: read(`${EXAMPLE}knowledge.md`),
});
// With a cube: chat names the product only in the cube-family section; the
// plain-marts doctrine that replaces it without cubes names none.
const CUBE_YAML = 'cubes:\n  - name: ACME.MARTS.CUBE_REVENUE\n';
const ACME = parseOrgConfigFiles({ orgYaml: 'branding:\n  productName: Acme Insights\n', semanticYaml: CUBE_YAML });
const UNBRANDED = parseOrgConfigFiles({ semanticYaml: CUBE_YAML });
const themed = (theme: string) =>
  parseOrgConfigFiles({ orgYaml: `branding:\n  productName: Acme Insights\n  theme:\n${theme}` });

// Every connector on, so the name checks cover every connector's prompt text.
const MODES: Record<string, (cfg: PromptConfig) => string> = {
  chat: (cfg) => analyticsSystemPrompt(cfg, ALL_CONNECTOR_TYPES),
  drilldown: (cfg) => dashboardDrilldownSystemPrompt(cfg, ALL_CONNECTOR_TYPES),
  dashboard: (cfg) => dashboardSystemPrompt(cfg, ALL_CONNECTOR_TYPES),
  certification: (cfg) => certificationReviewSystemPrompt(cfg, ALL_CONNECTOR_TYPES),
  builder: builderSystemPrompt,
};

const DEFAULT_ACCENT = "The accent is query.new's `primary` (`brand` is an alias for it: near-black in light, white in dark, purple in vibe).";

describe('productName', () => {
  it('is query.new with no saved config and from a pack that keeps it', () => {
    expect(productName(undefined)).toBe('query.new');
    expect(productName(PACK)).toBe('query.new');
  });

  it("is the org's branding.productName", () => {
    expect(productName(ACME)).toBe('Acme Insights');
  });
});

describe.each(Object.keys(MODES))('the %s prompt', (mode) => {
  const render = MODES[mode];

  it("names the org's product, never query.new", () => {
    const prompt = render(ACME);
    expect(prompt).toContain('Acme Insights');
    expect(prompt).not.toMatch(/query\.new/i);
  });

  it('changes only the name: the same config without it reads query.new everywhere it now reads the name', () => {
    expect(render(ACME).replaceAll('Acme Insights', 'query.new')).toBe(render(UNBRANDED));
  });

  it('says query.new with no saved config and from a pack that keeps it (byte for byte: golden.test.ts)', () => {
    // No saved config means no cubes, so the chat prompt names no product at all.
    if (mode !== 'chat') expect(render(undefined)).toContain('query.new');
    expect(render(PACK)).toContain('query.new');
    expect(render(UNBRANDED)).toContain('query.new');
  });

  // Prompt freeze: a session's frozen prompt is reused only while its base digest matches.
  it('a new product name is a new base, so frozen sessions recapture', () => {
    const snapshot = { system: render(PACK), digests: { base: digest(render(PACK)) } };
    expect(reusableSnapshot(snapshot, { base: render(PACK), sections: [] })).toBe(snapshot);
    expect(reusableSnapshot(snapshot, { base: render(ACME), sections: [] })).toBeUndefined();
  });
});

describe('builder prompt', () => {
  it('names the product where it describes the agent, the theme and the host', () => {
    const prompt = builderSystemPrompt(ACME);
    expect(prompt).toContain('You are the **Acme Insights Agent Builder**');
    expect(prompt).toContain("**Tailwind tokens** (Acme Insights's own theme)");
    expect(prompt).toContain('It runs inside Acme Insights, so it must look native');
    expect(prompt).toContain('— Acme Insights uses flat surfaces');
  });

  it('keeps the subtitle example neutral', () => {
    for (const cfg of [undefined, PACK, ACME]) {
      expect(builderSystemPrompt(cfg)).toContain('("Revenue model · data through Sep 28")');
    }
  });

  it("describes the default accent's colours only while the org's theme leaves primary alone", () => {
    expect(builderSystemPrompt(undefined)).toContain(DEFAULT_ACCENT);
    expect(builderSystemPrompt(PACK)).toContain(DEFAULT_ACCENT);
    expect(builderSystemPrompt(themed('    light:\n      ring: "#999999"\n'))).toContain(
      DEFAULT_ACCENT.replace('query.new', 'Acme Insights'),
    );
    for (const theme of ['    light:\n      primary: "#0B5FFF"\n', '    dark:\n      primary: "#7AA7FF"\n']) {
      const prompt = builderSystemPrompt(themed(theme));
      expect(prompt).toContain("The accent is Acme Insights's `primary` (`brand` is an alias for it). Use it");
      expect(prompt).not.toContain('near-black');
    }
  });
});

describe('hasCustomAccent', () => {
  it('is false with nothing configured and for a pack with no theme', () => {
    expect(hasCustomAccent(undefined)).toBe(false);
    expect(hasCustomAccent(PACK)).toBe(false);
    expect(hasCustomAccent(ACME)).toBe(false);
  });

  it('is true when either theme sets primary', () => {
    expect(hasCustomAccent(themed('    light:\n      primary: "#0B5FFF"\n'))).toBe(true);
    expect(hasCustomAccent(themed('    dark:\n      primary: "#7AA7FF"\n'))).toBe(true);
    expect(hasCustomAccent(themed('    light:\n      primary-foreground: "#ffffff"\n'))).toBe(false);
  });
});
