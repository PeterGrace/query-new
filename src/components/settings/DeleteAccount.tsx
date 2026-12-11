'use client';

import { useAuth } from '@/hooks/useAuth';
import { sendDeletion, TypedConfirmDelete } from './TypedConfirmDelete';

/** Settings → Account → Delete account. On success the account is gone; sign out. */
export function DeleteAccount({ email }: { email: string }) {
  const { signOut } = useAuth();
  return (
    <TypedConfirmDelete
      expected={email}
      what="your email address"
      buttonLabel="Delete my account"
      onConfirm={async (confirmEmail) => {
        await sendDeletion('/api/account', 'DELETE', { confirmEmail });
        await signOut();
      }}
    />
  );
}
