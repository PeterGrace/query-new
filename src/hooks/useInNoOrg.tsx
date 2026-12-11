'use client';

import { createContext, useContext, type ReactNode } from 'react';

// Set by NoOrgFrame around the pages an account in no org (DAT-1371) may open,
// a public paper's or dashboard's, so their header leaves out what reads an
// org's data for it: every such request 403s for this account (DAT-1898).
const InNoOrgContext = createContext(false);

export function InNoOrgProvider({ children }: { children: ReactNode }) {
  return <InNoOrgContext.Provider value={true}>{children}</InNoOrgContext.Provider>;
}

export function useInNoOrg(): boolean {
  return useContext(InNoOrgContext);
}
