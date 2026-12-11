'use client';

import { useCallback, useSyncExternalStore } from 'react';

// The user's "Visual story" setting (story blocks under chat replies). On by
// default; kept in this browser like the other display preferences, and sent
// with each chat message (useChat), so the server never stores a profile flag.
// Read without a provider so useChat works anywhere it is mounted.

const STORAGE_KEY = 'query-new-story-blocks';
const CHANGE_EVENT = 'query-new-story-blocks-change';

/** Whether story blocks are on for this browser; true unless the user turned them off. */
export function readStoryBlocksSetting(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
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

export function useStoryBlocksSetting(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, readStoryBlocksSetting, () => true);
  const setOn = useCallback((next: boolean) => {
    try {
      localStorage.setItem(STORAGE_KEY, next ? 'on' : 'off');
    } catch {
      /* storage unavailable */
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);
  return [on, setOn];
}
