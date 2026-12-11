// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchCase, useAutocomplete } from './useAutocomplete';

const load = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ghost-typer/autocomplete', () => ({ CompiledAutocomplete: { load } }));

describe('matchCase', () => {
  it('continues a word typed in capitals in capitals', () => {
    expect(matchCase('SELECT * FROM US', 'ers')).toBe('ERS');
    expect(matchCase('WRITE A PYTHON FUN', 'ction to')).toBe('CTION TO');
  });

  it('leaves ordinary casing alone', () => {
    expect(matchCase('write a python fun', 'ction to')).toBe('ction to');
    expect(matchCase('New Yo', 'rk')).toBe('rk');
    expect(matchCase('show U', 'sers')).toBe('sers');
  });

  it('leaves the ghost alone after a space or a non-letter', () => {
    expect(matchCase('SELECT * FROM ', 'users')).toBe('users');
    expect(matchCase('TOP 10', ' rows')).toBe(' rows');
  });

  it('finishes only the capitalized word when the rest of the prompt is lowercase', () => {
    expect(matchCase('my AI', 'm is to')).toBe('M is to');
    expect(matchCase('select * from US', 'ers')).toBe('ERS');
  });

  it('keeps the words after an acronym in a lowercase prompt lowercase', () => {
    expect(matchCase('the REST', ' of')).toBe(' of');
    expect(matchCase('what is the AWS', ' cli')).toBe(' cli');
    expect(matchCase('write a python FUNCTION', ' to')).toBe(' to');
  });
});

describe('useAutocomplete model loading', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not refetch on every keystroke after a failed load, and retries after a minute', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    load.mockRejectedValue(new Error('not a ghost-typer model.bin'));

    const { rerender } = renderHook(({ input }) => useAutocomplete(input, true), { initialProps: { input: 'sho' } });
    await act(async () => {});
    for (const input of ['show', 'show ', 'show m', 'show me']) {
      rerender({ input });
      await act(async () => {});
    }
    expect(load).toHaveBeenCalledTimes(1);

    load.mockResolvedValue({ suggest: () => ({ ghost: ' the', prob: 1, steps: [] }) });
    now.mockReturnValue(1_000_000 + 60_000);
    rerender({ input: 'show me all' });
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(2);
  });
});
