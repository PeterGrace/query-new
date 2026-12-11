'use client';

import { useEffect, useState } from 'react';
import { Database } from 'lucide-react';

export const SETUP_GUIDE_URL = 'https://github.com/stackblitz/query-new#local-development';
const RECHECK_MS = 5_000;

/**
 * Whether the app database answers, from the public readiness probe: false only
 * on its 503 (SELECT 1 failed), null when it can't tell (the server itself
 * didn't answer, or another status), so a blip never raises the banner.
 */
async function databaseReachable(): Promise<boolean | null> {
  try {
    const res = await fetch('/api/health?probe=ready', { cache: 'no-store' });
    if (res.status === 503) return false;
    return res.ok ? true : null;
  } catch {
    return null;
  }
}

/**
 * In development, a banner while the app's database can't be reached: the page
 * otherwise renders as if all were well and every request fails, which reads as
 * a broken app rather than a Postgres that isn't running. It re-checks while
 * shown and goes away once the database answers. Production builds render
 * nothing and make no request.
 */
export function DatabaseUnreachableBanner({ enabled = process.env.NODE_ENV === 'development' }: { enabled?: boolean }) {
  const [unreachable, setUnreachable] = useState(false);

  // On mount and on every focus: the root layout stays mounted across client
  // navigations, so a database that stops after the page loaded shows up the
  // next time the window is focused.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const check = () => {
      databaseReachable().then((reachable) => {
        if (!cancelled && reachable !== null) setUnreachable(!reachable);
      });
    };
    check();
    window.addEventListener('focus', check);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', check);
    };
  }, [enabled]);

  // While shown, every few seconds in a visible tab, so it goes away once Postgres answers.
  useEffect(() => {
    if (!unreachable) return;
    let cancelled = false;
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      databaseReachable().then((reachable) => {
        if (!cancelled && reachable !== null) setUnreachable(!reachable);
      });
    }, RECHECK_MS);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [unreachable]);

  if (!unreachable) return null;
  return (
    <div role="alert" className="bg-red-600 text-white px-4 py-2 flex items-center justify-between gap-2 text-sm font-medium z-50 relative shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <Database className="h-4 w-4 shrink-0" />
        <span>
          The app&apos;s database isn&apos;t reachable<span className="hidden sm:inline">, so nothing will load or save</span>. The terminal running <code className="font-mono">npm run dev</code> says why.
        </span>
      </div>
      <a href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer" className="px-2 py-1 rounded underline hover:bg-red-700 transition-colors shrink-0">
        Setup guide
      </a>
    </div>
  );
}
