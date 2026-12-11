'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { SERVER_CAPABILITIES, type Capabilities } from '@/lib/mode/capabilities';

// Resolved on the server (getCapabilities in the root layout, from QN_MODE)
// and passed down as a prop, like the branding: QN_MODE is a runtime env var,
// not NEXT_PUBLIC_, so one build serves both modes. Outside a provider,
// today's behaviour.
const CapabilitiesContext = createContext<Capabilities>(SERVER_CAPABILITIES);

export function CapabilitiesProvider({ value, children }: { value: Capabilities; children: ReactNode }) {
  return <CapabilitiesContext.Provider value={value}>{children}</CapabilitiesContext.Provider>;
}

export function useCapabilities(): Capabilities {
  return useContext(CapabilitiesContext);
}
