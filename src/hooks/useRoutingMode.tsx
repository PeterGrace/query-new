'use client';

import { createContext, useContext, useState, useCallback, ReactNode, useSyncExternalStore } from 'react';

export type RoutingMode = 'auto' | 'manual';

interface RoutingModeContextValue {
  mode: RoutingMode;
  setMode: (mode: RoutingMode) => void;
}

const RoutingModeContext = createContext<RoutingModeContextValue | undefined>(undefined);

const STORAGE_KEY = 'query-new-routing-mode';

function getStoredMode(): RoutingMode {
  if (typeof window === 'undefined') return 'auto';
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'auto' || stored === 'manual') {
      return stored;
    }
  } catch { /* storage unavailable */ }
  return 'auto';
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

export function RoutingModeProvider({ children }: { children: ReactNode }) {
  const isClient = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [mode, setModeState] = useState<RoutingMode>(() => {
    if (typeof window === 'undefined') return 'auto';
    return getStoredMode();
  });

  const setMode = useCallback((newMode: RoutingMode) => {
    setModeState(newMode);
    try { localStorage.setItem(STORAGE_KEY, newMode); } catch { /* storage unavailable */ }
  }, []);

  if (!isClient) {
    return null;
  }

  return (
    <RoutingModeContext.Provider value={{ mode, setMode }}>
      {children}
    </RoutingModeContext.Provider>
  );
}

export function useRoutingMode() {
  const context = useContext(RoutingModeContext);
  if (context === undefined) {
    throw new Error('useRoutingMode must be used within a RoutingModeProvider');
  }
  return context;
}
