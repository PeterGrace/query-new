import { AuthBrand } from '@/components/auth/AuthBrand';
import { AuthForm } from '@/components/auth/AuthForm';
import { getAuthSettings } from '@/lib/auth/config';
import { SIGN_IN_ORG_ID } from '@/lib/auth/sign-in-org';
import { getEnabledProviders } from '@/lib/auth/providers';
import { signInReturnTo } from '@/lib/auth/return-to';
import { signUpProviders } from '@/lib/auth/sign-up';
import { isMultiTenant, isSignUpOpen } from '@/lib/orgs/platform';

export const dynamic = 'force-dynamic';

interface LoginPageProps {
  searchParams: Promise<{ error?: string; returnTo?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const { error, returnTo } = await searchParams;
  const settings = await getAuthSettings(SIGN_IN_ORG_ID);
  // Multi-tenant, accounts on any domain sign in here (src/lib/auth/sign-up.ts),
  // so the deployment's domains and company name don't describe who may.
  const multiTenant = isMultiTenant();

  return (
    <div className="flex flex-1 min-h-0 overflow-y-auto bg-background p-4">
      <div className="m-auto w-full max-w-md">
        <AuthBrand />
        <AuthForm
          error={error}
          returnTo={signInReturnTo(returnTo) ?? undefined}
          providers={getEnabledProviders(settings.providers)}
          allowedEmailDomains={settings.allowedEmailDomains}
          displayName={multiTenant ? undefined : settings.displayName}
          anyDomain={multiTenant}
          firstRun={
            settings.source === 'first-run'
              ? { awaitingOwner: settings.providers.some((p) => p.type === 'setup') }
              : undefined
          }
          signUp={isSignUpOpen() && signUpProviders(settings.providers).length > 0 ? { mode: 'sign-in' } : undefined}
        />
      </div>
    </div>
  );
}
