'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import {
  SIDEBAR_COOKIE_MAX_AGE,
  SIDEBAR_COOKIE_NAME,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_WIDTH_COOKIE_NAME,
  clampSidebarWidth,
  isSidebarToggle,
  showsHistory,
  startsAsRail,
} from '@/lib/sidebar';
import { useIsMobile } from '@/hooks/useIsMobile';

export { showsHistory } from '@/lib/sidebar';

interface SidebarContextValue {
  isOpen: boolean;
  isMobile: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  /** The expanded desktop panel's width in px. */
  width: number;
  /** Sets the width; `persist` saves it, once a drag ends rather than every frame. */
  setWidth: (width: number, persist?: boolean) => void;
  /** Bumped whenever a session's metadata (e.g. labels) changes elsewhere,
   *  so the history list knows to refetch instead of going stale. */
  sessionsVersion: number;
  notifySessionsChanged: () => void;
  /** Bumped when a session's status bar may have changed (it was just marked
   *  viewed, or its run ended), so the list re-checks statuses only. */
  statusVersion: number;
  notifySessionStatusChanged: () => void;
  /** The last session renamed from the history panel, so an open chat's
   *  header shows the new title without a reload. */
  renamedSession: { id: string; title: string } | null;
  notifySessionRenamed: (id: string, title: string) => void;
  /** A session cookie was present on the server render. */
  signedIn: boolean;
  /** A prompt asked from outside the composer (the search dialog's "Ask"),
   *  waiting for the landing page to start a conversation with it. Kept here
   *  so it survives the navigation to "/". */
  askedPrompt: { prompt: string } | null;
  askQuery: (prompt: string) => void;
  clearAskedPrompt: () => void;
}

const SidebarContext = createContext<SidebarContextValue | undefined>(undefined);

function persist(open: boolean) {
  document.cookie = `${SIDEBAR_COOKIE_NAME}=${open ? 'open' : 'closed'}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}; samesite=lax`;
}

/**
 * Open/closed state for the history panel. Lives in the root layout so it
 * survives client navigation — pages remount on every route change, so
 * component-local state would reset each time you click a conversation.
 */
export function SidebarProvider({
  defaultOpen,
  defaultWidth = SIDEBAR_DEFAULT_WIDTH,
  signedIn,
  children,
}: {
  defaultOpen: boolean;
  defaultWidth?: number;
  signedIn: boolean;
  children: ReactNode;
}) {
  // Two states, one derived `isOpen`. The desktop panel sits beside the content
  // and its open/closed choice is worth remembering; the mobile one is a modal
  // overlay over three-quarters of the screen, so it starts closed and is never
  // persisted. Sharing one persisted state meant every conversation tap on a
  // phone (which closes the overlay) wrote `closed` and collapsed the panel on
  // the user's desktop.
  const [desktopOpen, setDesktopOpen] = useState(defaultOpen);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [width, setWidthState] = useState(() => clampSidebarWidth(defaultWidth));
  const setWidth = useCallback((next: number, save = false) => {
    const clamped = clampSidebarWidth(next);
    setWidthState(clamped);
    if (save) {
      document.cookie = `${SIDEBAR_WIDTH_COOKIE_NAME}=${clamped}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}; samesite=lax`;
    }
  }, []);
  const [sessionsVersion, setSessionsVersion] = useState(0);
  const notifySessionsChanged = useCallback(() => setSessionsVersion((v) => v + 1), []);
  const [statusVersion, setStatusVersion] = useState(0);
  const notifySessionStatusChanged = useCallback(() => setStatusVersion((v) => v + 1), []);
  const [renamedSession, setRenamedSession] = useState<{ id: string; title: string } | null>(null);
  const notifySessionRenamed = useCallback((id: string, title: string) => setRenamedSession({ id, title }), []);
  const [askedPrompt, setAskedPrompt] = useState<{ prompt: string } | null>(null);
  const askQuery = useCallback((prompt: string) => setAskedPrompt({ prompt }), []);
  const clearAskedPrompt = useCallback(() => setAskedPrompt(null), []);
  const isMobile = useIsMobile();
  // On a page with a side panel of its own the desktop panel is the rail until
  // opened there; that choice is the page's alone, neither saved nor carried
  // to the next page, so it never collapses the panel everywhere else.
  const pathname = usePathname() ?? '';
  const railPage = startsAsRail(pathname);
  const [railPageOpen, setRailPageOpen] = useState(false);
  const [railPagePath, setRailPagePath] = useState(pathname);
  if (pathname !== railPagePath) {
    setRailPagePath(pathname);
    setRailPageOpen(false);
  }
  const isOpen = isMobile ? mobileOpen : railPage ? railPageOpen : desktopOpen;

  const setOpen = useCallback(
    (open: boolean) => {
      if (isMobile) {
        setMobileOpen(open);
        return;
      }
      if (railPage) {
        setRailPageOpen(open);
        return;
      }
      setDesktopOpen(open);
      persist(open);
    },
    [isMobile, railPage]
  );

  const toggle = useCallback(() => setOpen(!isOpen), [setOpen, isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isSidebarToggle(e)) {
        e.preventDefault();
        toggle();
        return;
      }
      // The overlay variant is modal, so Escape has to dismiss it, unless a
      // layer inside it (a dialog, popover or menu) already took this Escape.
      if (e.key === 'Escape' && isMobile && !e.defaultPrevented) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggle, setOpen, isMobile]);

  return (
    <SidebarContext.Provider
      value={{
        isOpen,
        isMobile,
        setOpen,
        toggle,
        width,
        setWidth,
        sessionsVersion,
        notifySessionsChanged,
        statusVersion,
        notifySessionStatusChanged,
        renamedSession,
        notifySessionRenamed,
        signedIn,
        askedPrompt,
        askQuery,
        clearAskedPrompt,
      }}
    >
      {children}
    </SidebarContext.Provider>
  );
}

export function useSidebar() {
  const context = useContext(SidebarContext);
  if (!context) {
    throw new Error('useSidebar must be used within a SidebarProvider');
  }
  return context;
}

/** Whether the current page renders the history panel and its header button. */
export function useShowsHistory() {
  const pathname = usePathname();
  const { signedIn } = useSidebar();
  return signedIn && showsHistory(pathname);
}
