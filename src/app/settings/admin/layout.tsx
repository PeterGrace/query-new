import { AppShell } from '@/components/layout/AppShell';
import { AdminNav } from '@/components/settings/AdminNav';
import { requireAdminPage } from './access';
import { adminNavFor } from './nav';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { role } = await requireAdminPage();
  const items = adminNavFor(role).map(({ href, label }) => ({ href, label }));

  return (
    <AppShell>
      <div className="scrollbar-stable flex-1 overflow-y-auto overflow-x-hidden">
        <div className="@container max-w-5xl mx-auto p-4 sm:p-6 space-y-6">
          <h1 className="text-3xl font-bold">Admin</h1>
          <div className="flex flex-col @3xl:flex-row items-start gap-6">
            <AdminNav items={items} />
            <div className="min-w-0 w-full flex-1 space-y-6">{children}</div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
