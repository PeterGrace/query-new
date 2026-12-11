import { describe, expect, it } from 'vitest';
import { EVALS_YAML_HREF } from '@/components/settings/eval-run-api';
import { configFileDeepLink, configFileHref } from './config-files';

/** The Config files page's deep link, as the Semantic layer page's "View in file" builds it. */

describe('configFileHref and configFileDeepLink', () => {
  it('round-trips a file and line', () => {
    const href = configFileHref('semantic.yaml', 42);
    expect(href).toBe('/settings/admin/files?file=semantic.yaml&line=42');
    const params = Object.fromEntries(new URL(href, 'http://x').searchParams);
    expect(configFileDeepLink(params)).toEqual({ initialFile: 'semantic.yaml', initialLine: 42 });
    expect(configFileHref('org.yaml')).toBe('/settings/admin/files?file=org.yaml');
  });

  it('ignores a file that is not one, and a line that is not a positive whole number', () => {
    expect(configFileDeepLink({ file: 'secrets.yaml', line: '3' })).toEqual({});
    expect(configFileDeepLink({})).toEqual({});
    for (const line of ['0', '-2', '1.5', 'x', '']) expect(configFileDeepLink({ file: 'org.yaml', line })).toEqual({ initialFile: 'org.yaml', initialLine: undefined });
  });

  it("opens evals.yaml from the Evals page's link", () => {
    const params = Object.fromEntries(new URL(EVALS_YAML_HREF, 'http://x').searchParams);
    expect(configFileDeepLink(params)).toEqual({ initialFile: 'evals.yaml', initialLine: undefined });
  });

  it('takes the first of a repeated param', () => {
    expect(configFileDeepLink({ file: ['semantic.yaml', 'org.yaml'], line: ['7', '9'] })).toEqual({ initialFile: 'semantic.yaml', initialLine: 7 });
  });
});
