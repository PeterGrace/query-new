import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateAcmeDataset } from '../../../scripts/acme/generate.mjs';
import { EXPECTED_KPIS_FILE, parseCsv, renderExpectedKpis } from '../../../scripts/acme/expected-kpis.mjs';

// The cases are graded on fixtures/expected-kpis.json; it must be what the
// generator's data says, or the gate grades the agent against stale answers.

// Generating the dataset is synchronous CPU work: a timer can't interrupt it,
// only fail it afterwards on a slow or loaded machine. 0 turns vitest's limit off,
// so the result depends on the data alone.
const NO_TIME_LIMIT = 0;

describe('fixtures/expected-kpis.json', () => {
  it('matches the generated data (run node scripts/acme/expected-kpis.mjs)', () => {
    expect(readFileSync(EXPECTED_KPIS_FILE, 'utf8')).toBe(renderExpectedKpis(generateAcmeDataset()));
  }, NO_TIME_LIMIT);
});

describe('parseCsv', () => {
  it('reads quoted fields, doubled quotes and empty fields the way the CSVs write them', () => {
    expect(parseCsv('ID,NAME,CLOSED\nA-1,"Smith, ""Jr"" Co.",\nA-2,Plain,2026-01-01\n')).toEqual([
      { ID: 'A-1', NAME: 'Smith, "Jr" Co.', CLOSED: '' },
      { ID: 'A-2', NAME: 'Plain', CLOSED: '2026-01-01' },
    ]);
  });
});
