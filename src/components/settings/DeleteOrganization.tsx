'use client';

import { useRouter } from 'next/navigation';
import { sendDeletion, TypedConfirmDelete } from './TypedConfirmDelete';

/** Settings → Admin → Delete organization (owners). On success the org is gone for everyone; back to the start, in another org. */
export function DeleteOrganization({ slug }: { slug: string }) {
  const router = useRouter();
  return (
    <TypedConfirmDelete
      expected={slug}
      what="the organization's slug"
      buttonLabel="Delete organization"
      onConfirm={async (confirmSlug) => {
        await sendDeletion('/api/admin/org-deletion', 'POST', { confirmSlug });
        router.replace('/');
        router.refresh();
      }}
    />
  );
}
