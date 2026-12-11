import { describe, expect, it } from 'vitest';
import { TEMPLATE_FILES } from '@/lib/webcontainer/template.generated';
import { builderSystemPrompt } from './builder-prompt';
import { appDesignGuide } from './app-design-guide';

const BUILDER_SYSTEM_PROMPT = builderSystemPrompt(undefined);

// Components the builder is never meant to call directly.
const INTERNAL = new Set(['QnProvider', 'ErrorBoundary', 'getContext', 'onContext', 'onBuildState', 'post', 'palette']);

describe('builder design instructions', () => {
  it('embeds the design guide', () => {
    expect(BUILDER_SYSTEM_PROMPT).toContain(appDesignGuide(undefined));
  });

  it('documents every public UI/chart/pattern export of the app kit', () => {
    const kitFiles = ['src/qn/ui.tsx', 'src/qn/charts.tsx', 'src/qn/patterns.tsx', 'src/qn/hooks.ts', 'src/qn/bridge.ts'];
    const exported = kitFiles.flatMap((f) =>
      [...TEMPLATE_FILES[f].matchAll(/^export (?:function|const|class) (\w+)/gm)].map((m) => m[1]),
    );
    expect(exported.length).toBeGreaterThan(30);
    const undocumented = exported.filter((name) => !INTERNAL.has(name) && !BUILDER_SYSTEM_PROMPT.includes(name));
    expect(undocumented).toEqual([]);
  });
});
