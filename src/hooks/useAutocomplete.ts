import { useState, useEffect, useRef, useCallback } from 'react';
import { CompiledAutocomplete } from '@/lib/ghost-typer/autocomplete';
import { withoutBlockedWords } from '@/lib/ghost-typer/blocklist';

const MIN_LENGTH = 3;
const MODEL_URL = '/ghost-typer/model.bin';
const RETRY_AFTER_MS = 60_000;

// One model per page load, fetched the first time autocomplete is enabled.
// After a failed load (an expired session redirects model.bin to /login, or the
// 10.7 MB download drops) keystrokes don't refetch; the next one after
// RETRY_AFTER_MS does.
let modelPromise: Promise<CompiledAutocomplete> | null = null;
let failedAt = -Infinity;
function loadModel(): Promise<CompiledAutocomplete> | null {
  if (!modelPromise && Date.now() - failedAt >= RETRY_AFTER_MS) {
    modelPromise = CompiledAutocomplete.load(MODEL_URL).catch((err) => {
      console.error('[autocomplete] model load failed:', err);
      failedAt = Date.now();
      modelPromise = null;
      throw err;
    });
  }
  return modelPromise;
}

const isCapitals = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();

/**
 * The model lowercases its input, so its ghost text is lowercase. When the word
 * being typed is in capitals (`SELECT * FROM US`), finish it in capitals (`ERS`)
 * instead of producing `USers`. The words after it go to capitals only when the
 * whole prompt is in capitals, so an acronym in a lowercase prompt (`the REST`)
 * doesn't shout the rest of the suggestion. One capital (`Fun`, `U`) is
 * ordinary casing and leaves the ghost as is.
 */
export function matchCase(input: string, ghost: string): string {
  const partial = input.match(/\p{L}+$/u)?.[0] ?? '';
  if (partial.length < 2 || !isCapitals(partial)) return ghost;
  const [, word, rest] = ghost.match(/^(\S*)([\s\S]*)$/u)!;
  return word.toUpperCase() + (isCapitals(input) ? rest.toUpperCase() : rest);
}

export function useAutocomplete(input: string, enabled: boolean) {
  // The suggestion continues `input` exactly: it may finish the current word
  // ("ction to" after "a fun") or start with a space (" to the").
  const [suggestion, setSuggestion] = useState<string | null>(null);
  // Set to true when input change was caused by accepting a word — skip clear + recompute
  const acceptingRef = useRef(false);

  useEffect(() => {
    if (acceptingRef.current) {
      acceptingRef.current = false;
      return;
    }

    setSuggestion(null);

    if (!enabled || input.trim().length < MIN_LENGTH) return;

    let cancelled = false;
    loadModel()
      ?.then((model) => {
        if (cancelled) return;
        const ghost = withoutBlockedWords(input, model.suggest(input).ghost);
        if (ghost.trim()) setSuggestion(matchCase(input, ghost));
      })
      .catch(() => {
        // Logged once per failed load in loadModel.
      });

    return () => {
      cancelled = true;
    };
  }, [input, enabled]);

  const acceptNextWord = useCallback((): string | null => {
    if (!suggestion) return null;

    const match = suggestion.match(/^(\s*\S+)/);
    if (!match) return null;

    const word = match[1];
    const rest = suggestion.slice(word.length);

    acceptingRef.current = true;
    if (rest.trim()) {
      setSuggestion(rest);
    } else {
      setSuggestion(null);
    }

    return word;
  }, [suggestion]);

  const acceptAll = useCallback((): string | null => {
    if (!suggestion) return null;
    acceptingRef.current = true;
    const text = suggestion;
    setSuggestion(null);
    return text;
  }, [suggestion]);

  const clearSuggestion = useCallback(() => {
    setSuggestion(null);
  }, []);

  return { suggestion, acceptNextWord, acceptAll, clearSuggestion };
}
