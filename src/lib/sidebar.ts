/**
 * Pure helpers for the history panel, deliberately outside the `'use client'`
 * hook that consumes them.
 *
 * The cookie name in particular has to live here: every export of a client
 * module becomes a client *reference* when a Server Component imports it, so
 * `cookies().get(SIDEBAR_COOKIE_NAME)` in the root layout was looking up a
 * function instead of a string and silently reading nothing.
 */

export const SIDEBAR_COOKIE_NAME = 'query-new-sidebar';

export const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** The expanded desktop panel's width in px, which the user drags between the bounds. */
export const SIDEBAR_WIDTH_COOKIE_NAME = 'query-new-sidebar-width';
export const SIDEBAR_DEFAULT_WIDTH = 288;
export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 480;

/** A width clamped to the bounds; anything unparsable is the default. */
export function clampSidebarWidth(value: unknown): number {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(n)));
}

/**
 * Tailwind's `md`, which in v4 is `48rem` — resolved against the root font
 * size, not a fixed 768px. Matching it in rem keeps the JS (`isMobile`) and the
 * CSS (`max-md:`) in agreement for anyone whose browser font size isn't 16px;
 * a px query desynced them between ~768px and ~960px, leaving the overlay up
 * with no `inert`, no Escape and no close-on-navigate. This is the exact query
 * Tailwind v4 emits for `max-md`.
 */
export const MOBILE_QUERY = 'not all and (min-width: 48rem)';

/**
 * Routes with the history panel and its header button, for a signed-in viewer
 * (useShowsHistory adds that check): every page, 404s included, so the app's
 * nav and the way back to past conversations are always in the same place.
 * Except the pages without the app header (login, the public share views, the
 * marketing page). The pages with a side panel of their own keep it as its
 * icon rail (startsAsRail).
 */
export function showsHistory(pathname: string) {
  return !(
    pathname === '/login' ||
    pathname.startsWith('/login/') ||
    pathname === '/marketing' ||
    pathname.startsWith('/share/') ||
    pathname.startsWith('/dashboard/share/')
  );
}

/**
 * Pages with a side panel of their own, where the history panel starts as its
 * 56px icon rail on desktop whatever the saved preference:
 * /workflows/<id>/<session> (its chats, 224px), /dashboard/<id> (its chat,
 * 380px) and /paper/<id> (its chat and comments, 400px). The expanded panel beside either leaves a dashboard's grid ~100px
 * at a 768px window. It can still be opened there, for that page only.
 */
export function startsAsRail(pathname: string) {
  return (
    (/^\/dashboard\/[^/]+\/?$/.test(pathname) && !pathname.startsWith('/dashboard/share')) ||
    /^\/workflows\/[^/]+\/[^/]+\/?$/.test(pathname) ||
    /^\/paper\/[^/]+\/?$/.test(pathname)
  );
}

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
}

function isMacPlatform() {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform);
}

type ToggleKeyEvent = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'> & {
  target?: EventTarget | null;
};

/**
 * Does this keypress mean "toggle the history panel"? (⌘B, or Ctrl+B.)
 *
 * Matches on `e.key`, not `e.code`: `code` is a physical key position, so on a
 * Dvorak layout `KeyB` is where `x` is typed and the shortcut would fire on the
 * wrong key. Lowercasing also keeps it working with Caps Lock on, and
 * `!shiftKey` leaves Cmd+Shift+B (Chrome's bookmarks bar) alone.
 *
 * Ctrl+B is the macOS "back one character" binding, so there it is only claimed
 * outside text fields. Windows and Linux have no Cmd — Ctrl+B is their only
 * binding, and refusing it inside inputs made the advertised ⌘B shortcut dead
 * in the composer, which is where focus sits in a chat app.
 */
export function isSidebarToggle(e: ToggleKeyEvent, mac = isMacPlatform()): boolean {
  if (e.key.toLowerCase() !== 'b' || e.shiftKey || e.altKey) return false;
  if (e.metaKey) return true;
  if (!e.ctrlKey) return false;
  return !(mac && isTyping(e.target ?? null));
}
