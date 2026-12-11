'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';

/** The first user-perceived character: flags and ZWJ emoji stay whole. */
export function firstGrapheme(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (typeof Intl.Segmenter === 'function') {
    return new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(trimmed)[Symbol.iterator]().next().value
      ?.segment;
  }
  return [...trimmed][0];
}

/**
 * A 20px tile with an org's initial, tinted with the row's text colour, so it
 * stays a step darker than the row at rest, on hover and open, in every theme.
 *
 * `logoUrl`, the logo an admin set in Settings > Admin > Branding, stands in
 * for the tile, as it does for the Query wordmark in the brand row: as tall as the
 * tile and as wide as its shape needs, up to `max-w-14`, so a wordmark still
 * leaves the org's name room in the header's switcher (a narrower max-w in
 * `className` suits the rail). The tile comes back if the logo can't load.
 */
export function OrgMark({
  name,
  logoUrl,
  className,
}: {
  name?: string;
  logoUrl?: string | null;
  className?: string;
}) {
  // The URL that failed rather than a flag, so a different logo gets its own try.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (logoUrl && logoUrl !== failedUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- an org-supplied URL of unknown size; next/image needs its host allow-listed
      <img
        src={logoUrl}
        // Decorative: whatever shows the mark names the org (the switcher's aria-label).
        alt=""
        data-slot="org-mark"
        onError={() => setFailedUrl(logoUrl)}
        // min-w-5: the tile's width while the image loads, so a square logo moves nothing.
        className={cn('h-5 w-auto min-w-5 max-w-14 shrink-0 object-contain', className)}
      />
    );
  }
  return (
    <span
      aria-hidden
      data-slot="org-mark"
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-current/10 text-[11px] font-bold leading-none',
        className
      )}
    >
      {firstGrapheme(name ?? '')?.toUpperCase()}
    </span>
  );
}
