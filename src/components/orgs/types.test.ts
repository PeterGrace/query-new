// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FONT_CSS_STORAGE_KEY, FONT_SELECTION_STORAGE_KEY } from '@/lib/fonts/css';
import { reloadIntoOrg, switchToOrg } from './types';

/** The org boundary drops org-scoped browser state before it reloads at '/'. */

const KEYS = ['queued-prompt', FONT_CSS_STORAGE_KEY, FONT_SELECTION_STORAGE_KEY] as const;

/** What localStorage held at the moment of navigation; asserted outside the mock so a failure can't be swallowed. */
let atNavigation: Record<string, string | null> | null;
const assign = vi.fn();

function seed() {
  for (const key of KEYS) localStorage.setItem(key, `from org A: ${key}`);
  localStorage.setItem('theme', 'dark');
}

function expectClearedAtNavigation() {
  expect(assign).toHaveBeenCalledExactlyOnceWith('/');
  expect(atNavigation).toEqual({ 'queued-prompt': null, [FONT_CSS_STORAGE_KEY]: null, [FONT_SELECTION_STORAGE_KEY]: null, theme: 'dark' });
}

beforeEach(() => {
  localStorage.clear();
  atNavigation = null;
  assign.mockReset();
  assign.mockImplementation(() => {
    atNavigation = Object.fromEntries([...KEYS, 'theme'].map((key) => [key, localStorage.getItem(key)]));
  });
  vi.stubGlobal('location', { ...window.location, assign });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('reloadIntoOrg', () => {
  it('removes the queued prompt and cached fonts, keeps other preferences, then navigates', () => {
    seed();
    reloadIntoOrg();
    expectClearedAtNavigation();
  });

  it('still navigates when removeItem throws', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    reloadIntoOrg();
    expect(assign).toHaveBeenCalledExactlyOnceWith('/');
  });

  it('still navigates when reading localStorage throws', () => {
    assign.mockImplementation(() => {}); // the default mock reads storage, which is blocked here
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(() => reloadIntoOrg()).not.toThrow();
    expect(assign).toHaveBeenCalledExactlyOnceWith('/');
  });
});

describe('switchToOrg', () => {
  it('clears the queued prompt and cached fonts before navigating after a successful switch', async () => {
    seed();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    await switchToOrg('o-acme');
    expectClearedAtNavigation();
  });

  it('keeps the queued prompt and cached fonts, and stays, when the switch is refused', async () => {
    seed();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"nope"}', { status: 404 })));
    await expect(switchToOrg('o-acme')).rejects.toThrow('nope');
    for (const key of KEYS) expect(localStorage.getItem(key)).toBe(`from org A: ${key}`);
    expect(assign).not.toHaveBeenCalled();
  });
});
