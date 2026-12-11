import { redirect } from 'next/navigation';
import { requireAdminPage } from './access';
import { adminNavFor } from './nav';

export const dynamic = 'force-dynamic';

/** The area's start: its first page the viewer may open. */
export default async function AdminPage() {
  const { role } = await requireAdminPage();
  const [first] = adminNavFor(role);
  redirect(first?.href ?? '/settings');
}
