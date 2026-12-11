'use client';

import { useSyncExternalStore } from 'react';
import { MOBILE_QUERY } from '@/lib/sidebar';

function subscribe(callback: () => void) {
  const query = window.matchMedia(MOBILE_QUERY);
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}

/**
 * Is the viewport narrower than Tailwind's `md`?
 *
 * For anything expressible in CSS, prefer a `max-md:` / `md:` class — it needs
 * no JS and can't disagree with the server render. Reach for this only when the
 * decision can't be made in CSS: choosing an initial piece of React state (a
 * panel that should start collapsed on a phone), or overriding an inline
 * `style` that a media query has no way to beat.
 *
 * The server snapshot is `false`, so the first client render matches SSR and
 * then corrects. Gate anything visually jarring on a mounted flag rather than
 * assuming this is right on paint one.
 */
export function useIsMobile() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false
  );
}
