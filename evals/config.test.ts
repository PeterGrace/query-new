import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { answerCheckEnabled, evalProfileEmailDomain } from './config';

describe('evalProfileEmailDomain', () => {
  // Workflow-app access checks the profile's email against the org's allowed
  // domains, so an eval profile outside them can't edit the app it built.
  const packsDir = fileURLToPath(new URL('../packs/', import.meta.url));
  const packs = readdirSync(packsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  it.each(packs)('has a domain in packs/%s', (pack) => {
    const yaml = parseYaml(readFileSync(`${packsDir}${pack}/org.yaml`, 'utf8')) as {
      org: { allowedEmailDomains?: string[] };
    };
    expect(yaml.org.allowedEmailDomains?.length).toBeGreaterThan(0);
  });
  it('takes the first allowed domain', () => {
    expect(evalProfileEmailDomain(['example.com', 'example.org'])).toBe('example.com');
  });
  it('throws when the org allows no domain', () => {
    expect(() => evalProfileEmailDomain([])).toThrow(/allows no email domains/);
    expect(() => evalProfileEmailDomain(undefined)).toThrow(/allows no email domains/);
  });
});

describe('answerCheckEnabled', () => {
  it('is on when ROUTING_VERIFY_ANSWER is unset or set to anything but 0/false', () => {
    expect(answerCheckEnabled(undefined)).toBe(true);
    expect(answerCheckEnabled('')).toBe(true);
    expect(answerCheckEnabled('1')).toBe(true);
    expect(answerCheckEnabled('true')).toBe(true);
  });
  it('turns off with 0 or false', () => {
    expect(answerCheckEnabled('0')).toBe(false);
    expect(answerCheckEnabled('false')).toBe(false);
    expect(answerCheckEnabled(' FALSE ')).toBe(false);
  });
});
