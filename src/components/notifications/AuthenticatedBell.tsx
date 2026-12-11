'use client';

import { useSession } from 'next-auth/react';
import { NotificationBell } from './NotificationBell';

export function AuthenticatedBell() {
  const { data: session } = useSession();
  if (!session?.user) return null;
  return <NotificationBell />;
}
