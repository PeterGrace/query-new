import { SetupForm } from '@/components/auth/SetupForm';
import { getSetupLinkStatus } from '@/lib/auth/setup';

export const dynamic = 'force-dynamic';

interface SetupPageProps {
  searchParams: Promise<{ token?: string }>;
}

// A first-run install's one-time setup link (src/lib/auth/setup.ts). Reachable
// signed out (src/proxy.ts); signing in through it re-checks the token.
export default async function SetupPage({ searchParams }: SetupPageProps) {
  const { token } = await searchParams;
  const status = await getSetupLinkStatus(token);
  // Shown only to a valid link's holder, who may sign in as this address anyway.
  const signInAs = status === 'valid' ? process.env.BOOTSTRAP_ADMIN_EMAIL?.trim() || null : null;

  return (
    <div className="flex flex-1 min-h-0 overflow-y-auto bg-background p-4">
      <div className="m-auto w-full max-w-md">
        <SetupForm status={status} token={status === 'valid' ? token! : null} signInAs={signInAs} />
      </div>
    </div>
  );
}
