import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ICON_PATHS } from './paths.generated';

const dir = join(__dirname);
const manifest = JSON.parse(readFileSync(join(dir, 'icons.json'), 'utf8')) as {
  icons: { name: string; d: string; keywords: string[] }[];
};
const lucideMap = JSON.parse(readFileSync(join(dir, 'lucide-map.json'), 'utf8')) as Record<string, string>;

// The outputs are generated together by design/icons/build.py; this catches a
// hand edit to one of them. CI's icons workflow checks them against the source.
describe('Query icons', () => {
  const names = Object.keys(ICON_PATHS);

  it('icons.json, paths.generated.ts and svg/ list the same icons', () => {
    const svgs = readdirSync(join(dir, 'svg')).map((f) => f.replace(/\.svg$/, ''));
    expect(manifest.icons.map((i) => i.name).sort()).toEqual([...names].sort());
    expect(svgs.sort()).toEqual([...names].sort());
  });

  it('each svg and manifest entry carries the same path as paths.generated.ts', () => {
    for (const icon of manifest.icons) {
      expect(icon.d).toBe(ICON_PATHS[icon.name as keyof typeof ICON_PATHS]);
      const svg = readFileSync(join(dir, 'svg', `${icon.name}.svg`), 'utf8');
      expect(svg).toContain(`d="${icon.d}"`);
    }
  });

  it('every icon has keywords, and lucide-map.json only points at real icons', () => {
    for (const icon of manifest.icons) expect(icon.keywords.length).toBeGreaterThan(0);
    for (const target of Object.values(lucideMap)) expect(names).toContain(target);
  });
});
