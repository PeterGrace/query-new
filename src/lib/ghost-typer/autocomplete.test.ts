import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { CompiledAutocomplete } from './autocomplete';

const MODEL_PATH = fileURLToPath(new URL('../../../public/ghost-typer/model.bin', import.meta.url));

describe('ghost-typer model', () => {
  let model: CompiledAutocomplete;

  beforeAll(() => {
    const bytes = readFileSync(MODEL_PATH);
    model = new CompiledAutocomplete(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  });

  it('loads the vendored model.bin', () => {
    expect(model.vocab.length).toBeGreaterThan(1000);
    expect(model.contexts).toBeGreaterThan(0);
  });

  it('finishes a partial word without a leading space', () => {
    const { ghost } = model.suggest('write a python fun');
    expect(ghost).not.toBe('');
    expect(ghost.startsWith(' ')).toBe(false);
  });

  it('keeps the distribution cache small while typing a long prompt', () => {
    const prompt = 'show me the monthly revenue by region for the last two years and compare it with the forecast';
    for (let i = 1; i <= prompt.length; i++) model.suggest(prompt.slice(0, i));
    const cache = (model as unknown as { distCache: Map<string, unknown> }).distCache;
    expect(cache.size).toBeLessThanOrEqual(64);
  });

  it('carries the v6 per-word extension threshold', () => {
    expect(model.policy.ext).toBeGreaterThan(0);
    expect(model.policy.ext).toBeLessThanOrEqual(1);
  });

  it('extends past the first word only while each next word clears ext on its own', () => {
    // Cumulative probabilities, as steps() returns them.
    const steps = [
      { text: 'ction', prob: 0.7, support: 10 },
      { text: ' to', prob: 0.63, support: 10 }, // 0.9 on its own
      { text: ' the', prob: 0.441, support: 10 }, // 0.7 on its own
    ];
    // Each case gives a different ghost under the tau-only rule (ext: null).
    // ext keeps " to" although its cumulative 0.63 is below tau...
    const strict = { tau: 0.65, min_support: 0, max_words: 8, ext: 0.8 };
    expect(CompiledAutocomplete.apply(steps, strict).ghost).toBe('ction to');
    expect(CompiledAutocomplete.apply(steps, { ...strict, ext: null }).ghost).toBe('ction');
    // ...and stops at " the" although its cumulative 0.441 clears tau.
    const loose = { tau: 0.4, min_support: 0, max_words: 8, ext: 0.8 };
    expect(CompiledAutocomplete.apply(steps, loose).ghost).toBe('ction to');
    expect(CompiledAutocomplete.apply(steps, { ...loose, ext: null }).ghost).toBe('ction to the');
  });

  it('suggests nothing for empty input', () => {
    expect(model.suggest('').ghost).toBe('');
  });
});
