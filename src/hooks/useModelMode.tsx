'use client';

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  ReactNode,
} from 'react';
import type { ModelOption } from '@/lib/agent/models';

interface ModelModeContextValue {
  /** The model the next message will run on; '' = the server's default. */
  model: string;
  setModel: (model: string) => void;
  /**
   * Ids of the models this user may pick, from `/api/models`. Fewer than two
   * entries means there is nothing to choose and the picker hides itself —
   * which is also the pre-fetch state, so alternatives never flash for a non-admin.
   */
  available: string[];
  /** The default model's id; null until `/api/models` answers. */
  defaultModel: string | null;
  /** Picker label and description of a model; the bare id when it isn't one of {@link available}. */
  optionFor: (id: string) => ModelOption;
}

const ModelModeContext = createContext<ModelModeContextValue | undefined>(undefined);

const STORAGE_KEY = 'query-new-model';

// The server checks whatever is sent against the catalog, so a stale id here
// just runs on the default.
function getStoredModel(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    /* storage unavailable */
  }
  return '';
}

function isModelOption(value: unknown): value is ModelOption {
  if (!value || typeof value !== 'object') return false;
  const { id, label, description } = value as Record<string, unknown>;
  return typeof id === 'string' && typeof label === 'string' && (description === undefined || typeof description === 'string');
}

export function ModelModeProvider({ children }: { children: ReactNode }) {
  // Safe to read storage in the initializer: this provider mounts inside the
  // other preference providers (ThemeProvider, etc.), which render nothing
  // until client-side, so there is no server render to mismatch against.
  const [model, setModelState] = useState<string>(getStoredModel);
  const [options, setOptions] = useState<ModelOption[]>([]);
  const [defaultModel, setDefaultModel] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/models')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { models?: unknown; default?: unknown } | null) => {
        if (cancelled || !data) return;
        const models = Array.isArray(data.models) ? data.models.filter(isModelOption) : [];
        const fallback = typeof data.default === 'string' ? data.default : null;
        setOptions(models);
        setDefaultModel(fallback);
        // A stored model the server won't serve (admin revoked, model disabled,
        // stale localStorage) would be silently downgraded on every request —
        // reset it so the UI never claims a model that isn't running.
        setModelState((current) =>
          fallback && models.length > 0 && !models.some((m) => m.id === current) ? fallback : current,
        );
      })
      .catch(() => {
        /* leave the picker hidden */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setModel = useCallback((next: string) => {
    setModelState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const available = useMemo(() => options.map((m) => m.id), [options]);
  const optionFor = useCallback(
    (id: string): ModelOption => options.find((m) => m.id === id) ?? { id, label: id },
    [options],
  );

  return (
    <ModelModeContext.Provider value={{ model, setModel, available, defaultModel, optionFor }}>
      {children}
    </ModelModeContext.Provider>
  );
}

export function useModelMode() {
  const context = useContext(ModelModeContext);
  if (context === undefined) {
    throw new Error('useModelMode must be used within a ModelModeProvider');
  }
  return context;
}
