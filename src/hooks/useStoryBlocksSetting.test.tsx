// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { readStoryBlocksSetting, useStoryBlocksSetting } from './useStoryBlocksSetting';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('useStoryBlocksSetting', () => {
  it('is on by default', () => {
    expect(readStoryBlocksSetting()).toBe(true);
    expect(renderHook(() => useStoryBlocksSetting()).result.current[0]).toBe(true);
  });

  it('turns off and on, for every reader in the page', () => {
    const a = renderHook(() => useStoryBlocksSetting());
    const b = renderHook(() => useStoryBlocksSetting());
    act(() => a.result.current[1](false));
    expect(b.result.current[0]).toBe(false);
    expect(readStoryBlocksSetting()).toBe(false);
    act(() => b.result.current[1](true));
    expect(a.result.current[0]).toBe(true);
    expect(readStoryBlocksSetting()).toBe(true);
  });
});
