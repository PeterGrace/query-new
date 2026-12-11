'use client';

import { QueryStacked } from '@/components/brand/QueryLogo';
import { useBranding } from '@/hooks/useBranding';

/**
 * The product above the sign-in and sign-up cards, so a visitor sees where
 * they're signing in: the org's uploaded logo, else the Query logo.
 */
export function AuthBrand() {
  const { productName, logoUrl } = useBranding();
  if (logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- an org-supplied URL of unknown size; next/image needs its host allow-listed
    return <img src={logoUrl} alt={productName} className="mx-auto mb-6 block h-8 w-auto max-w-full object-contain" />;
  }
  return <QueryStacked label={productName} className="mx-auto mb-6 block h-16 w-auto text-foreground" />;
}
