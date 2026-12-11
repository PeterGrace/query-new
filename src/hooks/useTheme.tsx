'use client';

import { createContext, useContext, useState, useCallback, useEffect, ReactNode, useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark' | 'vibe' | 'system';
/** What is actually painted: 'system' resolves to light or dark from the OS. */
export type ResolvedTheme = Exclude<Theme, 'system'>;

interface ThemeContextValue {
  /** The user's choice, possibly 'system'. */
  theme: Theme;
  /** The theme on screen; read this to pick colours. */
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const STORAGE_KEY = 'query-new-theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function getStoredTheme(): Theme {
  if (typeof window === 'undefined') return 'light';
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored && ['light', 'dark', 'vibe', 'system'].includes(stored)) {
    return stored as Theme;
  }
  return 'light';
}

function applyTheme(theme: ResolvedTheme) {
  const root = document.documentElement;
  root.classList.remove('dark', 'vibe');
  if (theme === 'dark') {
    root.classList.add('dark');
  } else if (theme === 'vibe') {
    root.classList.add('vibe');
  }
}

function subscribe(callback: () => void) {
  window.addEventListener('storage', callback);
  return () => window.removeEventListener('storage', callback);
}

function getSnapshot() {
  return typeof window !== 'undefined';
}

function getServerSnapshot() {
  return false;
}

function subscribeSystemDark(callback: () => void) {
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const isClient = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const systemDark = useSyncExternalStore(
    subscribeSystemDark,
    () => window.matchMedia(DARK_QUERY).matches,
    () => false
  );
  const [theme, setThemeState] = useState<Theme>(() => {
    if (typeof window === 'undefined') return 'light';
    return getStoredTheme();
  });
  const resolvedTheme: ResolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  // Also follows OS appearance changes while 'system' is selected.
  useEffect(() => {
    applyTheme(resolvedTheme);
  }, [resolvedTheme]);

  const setTheme = useCallback((newTheme: Theme) => {
    setThemeState(newTheme);
    localStorage.setItem(STORAGE_KEY, newTheme);
  }, []);

  if (!isClient) {
    return null;
  }

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
