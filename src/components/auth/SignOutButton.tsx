'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';

export function SignOutButton() {
  const { signOut } = useAuth();
  const [pending, setPending] = useState(false);

  const handleClick = async () => {
    setPending(true);
    try {
      await signOut();
    } catch {
      setPending(false);
    }
  };

  return (
    <Button type="button" variant="destructive" onClick={handleClick} disabled={pending}>
      {pending ? 'Signing out...' : 'Sign Out'}
    </Button>
  );
}
