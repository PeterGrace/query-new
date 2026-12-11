'use client';

import { createContext, useContext } from 'react';

export interface PaperContextValue {
  paperId: string;
  canEdit: boolean;
  /** Signed in to the paper's org with edit rights: may run SQL and the agent. */
  canRun: boolean;
  /** Opens the paper chat with this prompt and sends it. */
  askQuery: (prompt: string) => void;
  /** Focuses a thread in the comments panel. */
  openThread: (threadId: string) => void;
  /** Accepts or rejects one suggestion. */
  resolveSuggestion: (id: string, accept: boolean) => void;
}

export const PaperContext = createContext<PaperContextValue | null>(null);

export function usePaperContext(): PaperContextValue {
  const ctx = useContext(PaperContext);
  if (!ctx) throw new Error('usePaperContext outside PaperContext');
  return ctx;
}
