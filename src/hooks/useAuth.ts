'use client';

import { useSession, signOut as nextAuthSignOut } from 'next-auth/react';
import { useCallback } from 'react';
import { clearOrgScopedStorage } from '@/components/orgs/types';

export function useAuth() {
  const { data: session, status } = useSession();

  // Navigate ourselves rather than follow Auth.js's redirect: it builds that URL
  // from the request origin, which in the standalone container is the listen
  // address (http://0.0.0.0:3000), not the host the user is on.
  const signOut = useCallback(async () => {
    clearOrgScopedStorage();
    await nextAuthSignOut({ redirect: false });
    window.location.href = '/login';
  }, []);

  return {
    user: session?.user ?? null,
    loading: status === 'loading',
    signOut,
  };
}
