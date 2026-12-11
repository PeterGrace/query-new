'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  buildFontCss,
  familiesOf,
  FONT_CSS_STORAGE_KEY,
  FONT_SELECTION_STORAGE_KEY,
  FONT_STYLE_ELEMENT_ID,
  parseStoredSelection,
  reconcileSelection,
} from '@/lib/fonts/css';
import {
  EMPTY_FONT_SELECTION,
  type CustomFontSummary,
  type FontSelection,
} from '@/lib/fonts/types';

interface CustomFontsContextValue {
  /** Every uploaded face in the workspace. */
  fonts: CustomFontSummary[];
  /** Distinct family names, in catalog order. */
  families: string[];
  /** Which family each slot uses in this browser. `null` = built-in Geist. */
  selection: FontSelection;
  setSlot: (slot: keyof FontSelection, family: string | null) => void;
  loading: boolean;
  /** Re-pull the catalog after an upload, rename, or delete. */
  refresh: () => Promise<void>;
}

const CustomFontsContext = createContext<CustomFontsContextValue | undefined>(undefined);

function readStoredSelection(): FontSelection {
  if (typeof window === 'undefined') return EMPTY_FONT_SELECTION;
  try {
    return parseStoredSelection(localStorage.getItem(FONT_SELECTION_STORAGE_KEY));
  } catch {
    return EMPTY_FONT_SELECTION;
  }
}

/** Writes the stylesheet into the `<style>` the boot script owns, creating it if needed. */
function applyFontCss(css: string) {
  let el = document.getElementById(FONT_STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = FONT_STYLE_ELEMENT_ID;
    document.head.appendChild(el);
  }
  if (el.textContent !== css) el.textContent = css;
  try {
    if (css) localStorage.setItem(FONT_CSS_STORAGE_KEY, css);
    else localStorage.removeItem(FONT_CSS_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/**
 * Owns the uploaded-font catalog and the viewer's per-browser choice of which
 * family styles body text and headings. Mounts inside the other preference
 * providers, which render nothing until client-side, so reading storage in the
 * initializer cannot mismatch a server render.
 */
export function CustomFontsProvider({ children }: { children: ReactNode }) {
  const [fonts, setFonts] = useState<CustomFontSummary[]>([]);
  const [selection, setSelection] = useState<FontSelection>(readStoredSelection);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/fonts');
      if (!res.ok) return; // signed out, or the table isn't there yet — keep the cached CSS
      const data: { fonts?: CustomFontSummary[] } = await res.json();
      setFonts(Array.isArray(data.fonts) ? data.fonts : []);
      setLoaded(true);
    } catch {
      /* leave whatever the boot script applied */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Once the catalog is known, drop selections for families that no longer
  // exist and regenerate the stylesheet. Before that, the boot script's cached
  // copy stays in place so the page doesn't flash back to the default font.
  useEffect(() => {
    if (!loaded) return;
    const reconciled = reconcileSelection(selection, fonts);
    if (reconciled.body !== selection.body || reconciled.heading !== selection.heading) {
      setSelection(reconciled);
      try {
        localStorage.setItem(FONT_SELECTION_STORAGE_KEY, JSON.stringify(reconciled));
      } catch {
        /* storage unavailable */
      }
      return;
    }
    applyFontCss(buildFontCss(fonts, selection));
  }, [fonts, loaded, selection]);

  const setSlot = useCallback((slot: keyof FontSelection, family: string | null) => {
    setSelection((current) => {
      const next = { ...current, [slot]: family };
      try {
        localStorage.setItem(FONT_SELECTION_STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  const families = useMemo(() => familiesOf(fonts), [fonts]);

  const value = useMemo(
    () => ({ fonts, families, selection, setSlot, loading, refresh }),
    [fonts, families, selection, setSlot, loading, refresh],
  );

  return <CustomFontsContext.Provider value={value}>{children}</CustomFontsContext.Provider>;
}

export function useCustomFonts() {
  const context = useContext(CustomFontsContext);
  if (context === undefined) {
    throw new Error('useCustomFonts must be used within a CustomFontsProvider');
  }
  return context;
}
