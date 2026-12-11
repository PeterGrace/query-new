'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { DEFAULT_BRANDING, type Branding } from '@/lib/org-config/branding';

// Resolved on the server (getBranding in the root layout) and passed down as
// a prop, so the first paint already carries the org's name.
const BrandingContext = createContext<Branding>(DEFAULT_BRANDING);

export function BrandingProvider({ value, children }: { value: Branding; children: ReactNode }) {
  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBranding(): Branding {
  return useContext(BrandingContext);
}
