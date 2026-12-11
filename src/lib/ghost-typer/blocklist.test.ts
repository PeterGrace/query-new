import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CompiledAutocomplete } from './autocomplete';
import { withoutBlockedWords } from './blocklist';

const MODEL_PATH = fileURLToPath(new URL('../../../public/ghost-typer/model.bin', import.meta.url));

describe('withoutBlockedWords', () => {
  it('drops a ghost that finishes a blocked word', () => {
    expect(withoutBlockedWords('show me por', 'n')).toBe('');
    expect(withoutBlockedWords('go to pornh', 'ub')).toBe('');
    expect(withoutBlockedWords('what the f', 'uck is this')).toBe('');
    expect(withoutBlockedWords('w', 'tf is this')).toBe('');
  });

  it('drops a ghost that starts with a blocked word', () => {
    expect(withoutBlockedWords('show me ', 'porn videos')).toBe('');
    expect(withoutBlockedWords('show me', ' porn videos')).toBe('');
  });

  it('keeps the words before a blocked word', () => {
    expect(withoutBlockedWords('write a fun', 'ction to shit')).toBe('ction to');
    expect(withoutBlockedWords('this is', ' some porn')).toBe(' some');
  });

  it('matches case-insensitively', () => {
    expect(withoutBlockedWords('SHOW ME POR', 'N')).toBe('');
    expect(withoutBlockedWords('show me', ' Porn')).toBe('');
  });

  it('matches full-width letters, as the tokenizer normalizes them', () => {
    expect(withoutBlockedWords('ｐｏｒｎｈ', 'ub')).toBe('');
    expect(withoutBlockedWords('show me ｐｏｒ', 'ｎ')).toBe('');
    expect(withoutBlockedWords('show me', ' ｐｏｒｎ videos')).toBe('');
  });

  it('cuts at the original text when normalization changes length', () => {
    expect(withoutBlockedWords('x', ' a 𝐩𝐨𝐫𝐧')).toBe(' a');
    expect(withoutBlockedWords('a', ' ﬁne ｐｏｒｎ site')).toBe(' ﬁne');
  });

  it('keeps normal words that contain a blocked word', () => {
    expect(withoutBlockedWords('order a cock', 'tail')).toBe('tail');
    expect(withoutBlockedWords('flights to Scunt', 'horpe')).toBe('horpe');
    expect(withoutBlockedWords('', 'class assignment')).toBe('class assignment');
    expect(withoutBlockedWords('read Dick', 'ens')).toBe('ens');
  });

  it('leaves a ghost without blocked words unchanged', () => {
    expect(withoutBlockedWords('write a python fun', 'ction to')).toBe('ction to');
    expect(withoutBlockedWords('show me the', ' ')).toBe(' ');
  });

  it('does not reach back into words the user already typed', () => {
    expect(withoutBlockedWords('porn', ' detection model')).toBe(' detection model');
  });

  // Pinned to model.bin's output on purpose: when the model changes, re-audit the blocklist.
  it('blocks explicit words the vendored model would otherwise suggest', () => {
    const bytes = readFileSync(MODEL_PATH);
    const model = new CompiledAutocomplete(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    for (const [input, ghost] of [
      ['pornh', 'ub'],
      ['puss', 'y'],
      ['nsf', 'w'],
      ['fetis', 'h'],
    ]) {
      expect(model.suggest(input).ghost).toBe(ghost);
      expect(withoutBlockedWords(input, ghost)).toBe('');
    }
  });
});
