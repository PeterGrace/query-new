'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';

// How the home page's Explore section was last left: open or collapsed, and
// on dashboards or apps. Kept in this browser like the other display
// preferences; open on dashboards until the user changes it.

export type LandingExploreTab = 'dashboards' | 'apps';

export interface LandingExplorePrefs {
  collapsed: boolean;
  tab: LandingExploreTab;
}

const STORAGE_KEY = 'query-new-landing-explore';
const CHANGE_EVENT = 'query-new-landing-explore-change';
const DEFAULTS: LandingExplorePrefs = { collapsed: false, tab: 'dashboards' };

// Without storage the choice still holds for this page load, so Hide works.
let memory: string | null = null;

// The raw string is the snapshot: useSyncExternalStore compares snapshots by
// identity, so a freshly parsed object would re-render on every read.
function readRaw(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? memory;
  } catch {
    return memory;
  }
}

function parse(raw: string | null): LandingExplorePrefs {
  if (!raw) return DEFAULTS;
  try {
    const value = JSON.parse(raw) as Partial<LandingExplorePrefs>;
    return {
      collapsed: value.collapsed === true,
      tab: value.tab === 'apps' ? 'apps' : 'dashboards',
    };
  } catch {
    return DEFAULTS;
  }
}

function subscribe(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

export function useLandingExplorePrefs(): [LandingExplorePrefs, (next: Partial<LandingExplorePrefs>) => void] {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const prefs = useMemo(() => parse(raw), [raw]);
  const update = useCallback((next: Partial<LandingExplorePrefs>) => {
    const value = JSON.stringify({ ...parse(readRaw()), ...next });
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch {
      memory = value;
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);
  return [prefs, update];
}
