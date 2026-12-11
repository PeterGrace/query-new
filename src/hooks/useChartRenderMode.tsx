'use client';

import { createContext, useContext, useState, useCallback, ReactNode, useSyncExternalStore } from 'react';

export type ChartRenderMode = 'panel' | 'inline';

interface ChartRenderModeContextValue {
  mode: ChartRenderMode;
  setMode: (mode: ChartRenderMode) => void;
}

const ChartRenderModeContext = createContext<ChartRenderModeContextValue | undefined>(undefined);

const STORAGE_KEY = 'query-new-chart-render-mode';

function getStoredMode(): ChartRenderMode {
  if (typeof window === 'undefined') return 'inline';
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'panel' || stored === 'inline') {
    return stored;
  }
  return 'inline';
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

export function ChartRenderModeProvider({ children }: { children: ReactNode }) {
  const isClient = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [mode, setModeState] = useState<ChartRenderMode>(() => {
    if (typeof window === 'undefined') return 'inline';
    return getStoredMode();
  });

  const setMode = useCallback((newMode: ChartRenderMode) => {
    setModeState(newMode);
    localStorage.setItem(STORAGE_KEY, newMode);
  }, []);

  if (!isClient) {
    return null;
  }

  return (
    <ChartRenderModeContext.Provider value={{ mode, setMode }}>
      {children}
    </ChartRenderModeContext.Provider>
  );
}

export function useChartRenderMode() {
  const context = useContext(ChartRenderModeContext);
  if (context === undefined) {
    throw new Error('useChartRenderMode must be used within a ChartRenderModeProvider');
  }
  return context;
}
