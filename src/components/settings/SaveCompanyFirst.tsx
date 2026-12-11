import Link from 'next/link';
import { COMPANY_SETTINGS_PATH } from '@/lib/org-config/first-version';

/**
 * A settings page with nothing stored: what applies meanwhile (`meanwhile`,
 * e.g. "the LLM uses this deployment's defaults") and that Company & sign-in
 * saves the first version (src/lib/org-config/first-version.ts).
 */
export function SaveCompanyFirst({ meanwhile, then }: { meanwhile?: string; then: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      No org config is saved yet{meanwhile ? `, so ${meanwhile}` : ''}. Save{' '}
      <Link href={COMPANY_SETTINGS_PATH} className="underline underline-offset-2 hover:text-foreground">
        Company &amp; sign-in
      </Link>{' '}
      first, then {then}.
    </p>
  );
}
