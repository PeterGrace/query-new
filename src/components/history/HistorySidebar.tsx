'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import {
  AppWindow,
  ChevronDown,
  FileText,
  LayoutDashboard,
  MessageCircle,
  MessageSquare,
  PanelLeft,
  Pin,
  Search,
  Settings2,
  SquarePen,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { LabelFilter } from '@/components/labels/LabelFilter';
import { NotificationsNavItem } from '@/components/notifications/NotificationsNavItem';
import { QueryWordmark } from '@/components/brand/QueryLogo';
import { OrgSwitcher } from '@/components/orgs/OrgSwitcher';
import { SidebarNavButton, SidebarNavLink } from '@/components/layout/SidebarNavItem';
import { useSidebar } from '@/hooks/useSidebar';
import { useSidebarResize } from '@/hooks/useSidebarResize';
import { useBranding } from '@/hooks/useBranding';
import { cn } from '@/lib/utils';
import { formatDate as formatShownDate } from '@/lib/format-date';
import { SessionListSkeleton, SessionRow, type HistorySession } from './SessionRow';
import { SidebarSection } from './SidebarSection';
import { HistorySearchDialog } from './HistorySearchDialog';

type Session = HistorySession;

/** What GET /api/sessions/status returns per session. */
type StatusUpdate = Pick<Session, 'id' | 'title' | 'updated_at' | 'status' | 'status_seen' | 'error_summary'>;

/** Status polling while any listed session is running, and otherwise. */
export const ACTIVE_POLL_MS = 5_000;
export const IDLE_POLL_MS = 30_000;

function byUpdatedDesc(a: Session, b: Session): number {
  return (b.updated_at ?? '').localeCompare(a.updated_at ?? '');
}

/** Folds a status poll into the list: fresh fields, and rows that are gone dropped. */
function mergeStatus(prev: Session[], fresh: Map<string, StatusUpdate>): Session[] {
  return prev
    .filter((s) => fresh.has(s.id))
    .map((s) => {
      const u = fresh.get(s.id)!;
      return {
        ...s,
        title: u.title,
        updated_at: u.updated_at,
        status: u.status ?? null,
        status_seen: u.status_seen ?? false,
        error_summary: u.error_summary ?? null,
      };
    })
    .sort(byUpdatedDesc);
}

function formatDate(dateString: string) {
  const date = new Date(dateString);
  const now = new Date();
  // Compare calendar dates in local timezone, not raw milliseconds
  const dateLocal = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const nowLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((nowLocal.getTime() - dateLocal.getTime()) / (1000 * 60 * 60 * 24));

  if (days === 0) {
    return 'Today';
  } else if (days === 1) {
    return 'Yesterday';
  } else if (days < 7) {
    return `${days} days ago`;
  } else {
    return formatShownDate(date);
  }
}

/** All lists chats updated in the last two months. */
export const RECENT_DAYS = 60;
function isOlder(session: Session, now: number): boolean {
  return new Date(session.updated_at).getTime() < now - RECENT_DAYS * 24 * 60 * 60 * 1000;
}

/** Sessions under their date headings, newest first as listed. */
function groupByDate(list: Session[]): [string, Session[]][] {
  const groups = new Map<string, Session[]>();
  for (const session of list) {
    const date = formatDate(session.updated_at);
    groups.set(date, [...(groups.get(date) ?? []), session]);
  }
  return [...groups];
}

export function HistorySidebar() {
  const { isOpen, isMobile, setOpen, sessionsVersion, statusVersion, width, setWidth, notifySessionRenamed, askQuery } = useSidebar();
  const branding = useBranding();
  const pathname = usePathname();
  // The desktop panel collapses to a rail of its menu's icons; the mobile
  // overlay just slides away.
  const rail = !isOpen && !isMobile;
  // The landing page swaps itself to /chat/<id> with replaceState once the
  // first message creates a session, so the path is the source of truth.
  const currentSessionId = pathname.startsWith('/chat/')
    ? pathname.slice('/chat/'.length)
    : undefined;
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);
  // Set when a menu item moves focus itself (rename) or moves the row (pin),
  // so the closing menu doesn't send focus back to a trigger that's gone.
  const menuFocusRef = useRef<{ kind: 'rename' } | { kind: 'pin'; id: string } | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [allOpen, setAllOpen] = useState(true);
  // The rail's Pinned or All popover, whichever is open.
  const [railList, setRailList] = useState<'pinned' | 'all' | null>(null);
  const [showOlder, setShowOlder] = useState(false);
  // When the two-month window ends: fixed for the panel's life, which is
  // plenty for a window counted in months.
  const [now] = useState(() => Date.now());
  const { resizing, handleProps: resizeHandleProps } = useSidebarResize({ panelRef: navRef, width, setWidth });
  // The list is needed while the panel is open, or a rail popover lists it.
  // The search dialog fetches its own results.
  const listShown = isOpen || (rail && railList !== null);
  const router = useRouter();
  const sessionsRef = useRef(sessions);
  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);
  const labelFilterRef = useRef<string[]>([]);
  useEffect(() => {
    labelFilterRef.current = labelFilter;
  }, [labelFilter]);
  // Only the latest list request may write: a slower response to an earlier
  // filter would otherwise leave the panel showing its results.
  const latestRequestRef = useRef(0);
  // When the server read the current list: the status poll asks for sessions
  // shared since then.
  const listedAtRef = useRef<string | null>(null);

  const fetchSessions = useCallback(async (labelIds: string[] = []) => {
    const requestId = ++latestRequestRef.current;
    try {
      const params = new URLSearchParams();
      if (labelIds.length) params.set('labels', labelIds.join(','));
      const qs = params.toString();
      const response = await fetch(`/api/sessions${qs ? `?${qs}` : ''}`);
      const data = await response.json();
      if (requestId !== latestRequestRef.current) return;
      const list: Session[] = data.sessions || [];
      listedAtRef.current = typeof data.listedAt === 'string' ? data.listedAt : null;
      setSessions(list);
    } catch (error) {
      console.error('Failed to fetch sessions:', error);
    } finally {
      if (requestId === latestRequestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (listShown) {
      setLoading(true);
      fetchSessions(labelFilter);
    }
    // Label changes refetch through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listShown, fetchSessions]);

  // Loads the list: on mount, on every label filter change, when the active conversation changes, on reopen, and whenever a session's labels
  // are edited elsewhere (sessionsVersion). The active-conversation case
  // matters because the panel no longer unmounts — it is how a newly created
  // session joins the list. The reopen case replaces the refetch the old
  // Sheet got from remounting, so a title the agent wrote after the last
  // fetch isn't stuck as "Untitled".
  useEffect(() => {
    // The collapsed rail lists nothing, so there is nothing to keep fresh until
    // it reopens — which is what the listShown dependency is for.
    if (!listShown) return;
    fetchSessions(labelFilter);
  }, [labelFilter, currentSessionId, listShown, fetchSessions, sessionsVersion]);

  // Statuses only, without the list's labels and opening-message scan.
  const pollStatus = useCallback(async () => {
    let fresh: StatusUpdate[];
    let requested: Set<string>;
    try {
      const visible = sessionsRef.current;
      requested = new Set(visible.map((s) => s.id));
      // An empty list still polls, so a first conversation started elsewhere shows.
      const params = new URLSearchParams();
      if (visible.length) params.set('ids', visible.map((s) => s.id).join(','));
      if (labelFilterRef.current.length) params.set('labels', labelFilterRef.current.join(','));
      if (listedAtRef.current) params.set('since', listedAtRef.current);
      const head = [...visible].sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id.localeCompare(a.id))[0];
      if (head?.updated_at) {
        params.set('updatedAt', head.updated_at);
        params.set('headId', head.id);
      }
      const response = await fetch(`/api/sessions/status?${params}`);
      if (!response.ok) return;
      const data = await response.json();
      fresh = data.sessions ?? [];
      if (data.hasNewer) {
        await fetchSessions(labelFilterRef.current);
        return;
      }
    } catch {
      return;
    }
    const byId = new Map(fresh.map((s) => [s.id, s]));
    // The list was replaced while the poll was out (a label filter, another
    // conversation): its rows weren't asked about, so merging would drop them.
    setSessions((prev) =>
      prev.length === requested.size && prev.every((s) => requested.has(s.id)) ? mergeStatus(prev, byId) : prev,
    );
  }, [fetchSessions]);

  // Keeps the bars current: every ACTIVE_POLL_MS while a listed session is
  // running, IDLE_POLL_MS otherwise. Paused while the tab is hidden, and at
  // once when it comes back. The collapsed panel doesn't poll; reopening it
  // refetches the list above.
  const anyRunning = sessions.some((s) => s.status === 'running');
  useEffect(() => {
    if (!isOpen) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let inFlight = false;
    let lastPoll = 0;
    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const schedule = () => {
      clear();
      if (stopped || document.visibilityState === 'hidden') return;
      timer = setTimeout(poll, anyRunning ? ACTIVE_POLL_MS : IDLE_POLL_MS);
    };
    const poll = async () => {
      timer = null;
      if (inFlight) return;
      inFlight = true;
      lastPoll = Date.now();
      try {
        await pollStatus();
      } finally {
        inFlight = false;
      }
      schedule();
    };
    // visibilitychange and focus usually fire together; one poll serves both.
    const onWake = () => {
      if (document.visibilityState === 'hidden') {
        clear();
        return;
      }
      if (inFlight || Date.now() - lastPoll < 1000) return;
      void poll();
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    schedule();
    return () => {
      stopped = true;
      clear();
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [isOpen, anyRunning, pollStatus]);

  // The open session was just marked viewed or its run ended: re-check now
  // rather than at the next poll.
  const handledStatusVersion = useRef(statusVersion);
  useEffect(() => {
    if (statusVersion === handledStatusVersion.current) return;
    handledStatusVersion.current = statusVersion;
    if (isOpen) void pollStatus();
  }, [statusVersion, isOpen, pollStatus]);

  const handleDelete = async (sessionId: string) => {
    if (!confirm('Delete this conversation?')) return;

    try {
      await fetch(`/api/sessions?id=${sessionId}`, { method: 'DELETE' });
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      // Don't leave the user sitting on a conversation that no longer exists.
      if (sessionId === currentSessionId) {
        router.push('/');
      }
    } catch (error) {
      console.error('Failed to delete session:', error);
    }
  };

  const handleTogglePin = async (session: Session) => {
    const pinned = !session.pinned;
    const setPinned = (value: boolean) =>
      setSessions((prev) => prev.map((s) => (s.id === session.id ? { ...s, pinned: value } : s)));
    // The row moves between sections, so its menu trigger is remounted; focus
    // follows it there once the menu has closed.
    menuFocusRef.current = { kind: 'pin', id: session.id };
    setPinned(pinned);
    try {
      const response = await fetch(`/api/sessions/${session.id}/pin`, { method: pinned ? 'PUT' : 'DELETE' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      console.error('Failed to pin session:', error);
      setPinned(!pinned);
      toast.error(pinned ? 'Could not pin the conversation' : 'Could not unpin the conversation');
    }
  };

  const handleMenuCloseAutoFocus = (e: Event) => {
    const pending = menuFocusRef.current;
    if (!pending) return;
    menuFocusRef.current = null;
    e.preventDefault();
    if (pending.kind === 'pin') {
      // After Radix's own focus restore, which runs on a timeout as the
      // menu unmounts with the row it came from.
      setTimeout(() => {
        const row = [...(navRef.current?.querySelectorAll<HTMLElement>('[data-session-id]') ?? [])].find(
          (el) => el.dataset.sessionId === pending.id,
        );
        // A collapsed destination section hides the row: its header instead.
        const headerId = row?.closest('[hidden]') ? row.closest('section')?.getAttribute('aria-labelledby') : null;
        const target = headerId
          ? document.getElementById(headerId)
          : row?.querySelector<HTMLElement>('[data-row-menu-trigger]');
        target?.focus();
      }, 0);
    }
  };

  // The overlay variant covers the content, so navigating has to dismiss it.
  const handleNavigate = () => {
    if (isMobile) {
      setOpen(false);
    }
  };

  const handleRenameStart = (session: Session) => {
    menuFocusRef.current = { kind: 'rename' };
    setRenamingId(session.id);
    setRenameValue(session.title || '');
    setTimeout(() => renameInputRef.current?.focus(), 0);
  };

  const handleRenameSubmit = async (sessionId: string) => {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    try {
      const response = await fetch(`/api/sessions`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: sessionId, title: trimmed }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, title: trimmed } : s))
      );
      notifySessionRenamed(sessionId, trimmed);
    } catch (error) {
      console.error('Failed to rename session:', error);
      toast.error('Could not rename the conversation');
    }
    setRenamingId(null);
  };

  const filtered = labelFilter.length > 0;
  const clearFilters = () => setLabelFilter([]);
  const pinnedSessions = sessions.filter((s) => s.pinned);
  const unpinned = sessions.filter((s) => !s.pinned);
  // All lists the last two months; older chats wait behind "Show older chats".
  // A label filter lists every match.
  const olderCount = unpinned.filter((s) => isOlder(s, now)).length;
  const listedUnpinned = showOlder || filtered ? unpinned : unpinned.filter((s) => !isOlder(s, now));

  const renderSession = (session: Session) => (
    <SessionRow
      key={session.id}
      session={session}
      isCurrent={session.id === currentSessionId}
      onNavigate={handleNavigate}
      onRenameStart={() => handleRenameStart(session)}
      onTogglePin={() => void handleTogglePin(session)}
      onDelete={() => void handleDelete(session.id)}
      onMenuCloseAutoFocus={handleMenuCloseAutoFocus}
      renameInputRef={renameInputRef}
      rename={
        renamingId === session.id
          ? {
              value: renameValue,
              onChange: setRenameValue,
              onSubmit: () => void handleRenameSubmit(session.id),
              onCancel: () => setRenamingId(null),
            }
          : undefined
      }
    />
  );

  const toggleLabel = isOpen ? 'Close history' : 'Open history';

  /** Rows under date headings ("Today", "3 days ago", "Nov 9"), on the menu's icon column. */
  const renderGrouped = (list: Session[]) =>
    groupByDate(list).map(([date, dateSessions]) => (
      <div key={date}>
        <div className="pt-2.5 pb-0.5 pl-5 pr-3">
          <span className="text-xs text-muted-foreground">{date}</span>
        </div>
        {dateSessions.map(renderSession)}
      </div>
    ));

  /** A section's list in the rail's popover: plain links that close it. */
  const renderRailList = (list: Session[], empty: string) =>
    loading ? (
      <SessionListSkeleton rows={4} label="Loading conversations" />
    ) : list.length === 0 ? (
      <p className="px-2 py-3 text-xs text-muted-foreground">{empty}</p>
    ) : (
      groupByDate(list).map(([date, dateSessions]) => (
        <div key={date}>
          <p className="px-2 pt-2 pb-0.5 text-xs text-muted-foreground">{date}</p>
          {dateSessions.map((session) => (
            <Link
              key={session.id}
              href={`/chat/${session.id}`}
              aria-current={session.id === currentSessionId ? 'page' : undefined}
              onClick={() => setRailList(null)}
              className={cn(
                'block truncate rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent focus-visible:bg-accent',
                session.id === currentSessionId ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {session.title || 'Untitled conversation'}
            </Link>
          ))}
        </div>
      ))
    );

  return (
    <>
      <nav
        id="chat-history"
        ref={navRef}
        aria-label="Chat history"
        // The mobile overlay is only translated off screen when closed, so
        // `inert` is what keeps it out of the tab order and the accessibility
        // tree. The desktop panel collapses to a rail that stays usable.
        inert={isMobile && !isOpen}
        style={{ '--sidebar-width': `${width}px` } as React.CSSProperties}
        className={cn(
          'bg-sidebar relative flex shrink-0 flex-col overflow-hidden border-r duration-200 ease-out motion-reduce:transition-none',
          // Below md there is no room to push the content over, so overlay it.
          // The overlay slides on `transform` rather than `width`: animating
          // width reflows the whole session list every frame, which visibly
          // janks on a phone, and it wipes rather than slides.
          'max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:w-[min(20rem,85vw)] max-md:shadow-xl',
          'transition-[width] max-md:transition-transform',
          // Collapsed, the desktop panel keeps a rail of its menu's icons.
          isOpen ? 'md:w-(--sidebar-width)' : 'md:w-14',
          resizing && 'transition-none',
          // Keyed off `isMobile && isOpen`, not `isOpen` alone. `isMobile` is
          // false on the server and on the first client render, so gating on it
          // is what keeps a phone's cold load from painting a full-height panel
          // and a black scrim before hydration corrects them.
          isMobile && isOpen ? 'max-md:translate-x-0' : 'max-md:-translate-x-full'
        )}
      >
        {/* Fixed inner width so text doesn't reflow while the panel animates.
            The overlay slides instead of resizing, so there it just fills. */}
        <div className={cn('flex flex-1 flex-col min-h-0', rail ? 'w-14' : 'w-(--sidebar-width) max-md:w-full')}>
          {/* Brand and the panel's toggle. The mark sits on the menu's icon
              column and the name on its label column. */}
          <div className="flex shrink-0 items-center gap-2 px-2 pt-3 pb-1">
            {!rail && (
              <Link
                href="/"
                onClick={handleNavigate}
                className="flex min-w-0 items-center gap-2 rounded-lg px-2.5 py-1 hover:opacity-80"
              >
                {/* An org's uploaded logo, else the Query wordmark. */}
                {branding.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- an org-supplied URL of unknown size; next/image needs its host allow-listed
                  <img src={branding.logoUrl} alt={branding.productName} className="h-6 w-auto max-w-full object-contain object-left" />
                ) : (
                  // The row's h-6, like an uploaded logo, so neither moves the menu below.
                  // ml-0.75 puts the Q's centre (~7px into the 20px-tall mark) on the menu's glyph column.
                  <span className="flex h-6 items-center">
                    <QueryWordmark label={branding.productName} className="ml-0.75 block h-5 w-auto text-sidebar-foreground" />
                  </span>
                )}
              </Link>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setOpen(!isOpen)}
              // In the rail, centred on the glyph column like every icon below.
              className={cn('rounded-lg text-muted-foreground hover:text-foreground', rail ? 'ml-1' : 'ml-auto')}
              title={`${toggleLabel} (⌘B)`}
              aria-label={toggleLabel}
              aria-expanded={isOpen}
              aria-controls="chat-history"
            >
              <PanelLeft className="size-4" />
            </Button>
          </div>

          {/* The app's menu; in the rail, its icons, in the same place. */}
          <div className="flex shrink-0 flex-col gap-0.5 px-2 pt-1 pb-2">
            <SidebarNavLink href="/" onClick={handleNavigate} icon={<SquarePen aria-hidden />} label="New chat" collapsed={rail} />
            <SidebarNavButton
              icon={<Search aria-hidden />}
              label="Search"
              collapsed={rail}
              onClick={() => setSearchOpen(true)}
              aria-haspopup="dialog"
            />
            <NotificationsNavItem collapsed={rail} onNavigate={handleNavigate} />
            <SidebarNavLink href="/papers" onClick={handleNavigate} icon={<FileText aria-hidden />} label="Papers" collapsed={rail} />
            <SidebarNavLink href="/dashboard" onClick={handleNavigate} icon={<LayoutDashboard aria-hidden />} label="Dashboards" collapsed={rail} />
            <SidebarNavLink href="/workflows" onClick={handleNavigate} icon={<AppWindow aria-hidden />} label="Apps" collapsed={rail} />
          </div>

          {/* Pinned and All. Their headers stay put while only All's list
              scrolls (no scrollbar: it crowds the narrow panel); in the rail
              each is an icon opening its list beside it. */}
          <SidebarSection
            id="history-pinned"
            icon={Pin}
            label="Pinned"
            expanded={pinnedOpen}
            onToggle={() => setPinnedOpen((v) => !v)}
            rail={rail}
            railOpen={railList === 'pinned'}
            onRailOpenChange={(open) => setRailList(open ? 'pinned' : null)}
            railContent={renderRailList(pinnedSessions, 'No pinned conversations yet')}
            className={rail ? undefined : 'pb-3'}
            listClassName="scrollbar-none max-h-[30vh] overflow-y-auto overscroll-contain"
          >
            {loading ? (
              // About the empty line's height, the commonest outcome.
              <SessionListSkeleton rows={1} label="Loading pinned conversations" />
            ) : pinnedSessions.length === 0 ? (
              <p className="py-1 pl-[46px] pr-3 text-xs text-muted-foreground">
                {filtered ? 'No pinned conversations match' : 'No pinned conversations yet'}
              </p>
            ) : (
              renderGrouped(pinnedSessions)
            )}
          </SidebarSection>

          <SidebarSection
            id="history-all"
            icon={MessageCircle}
            label="All"
            expanded={allOpen}
            onToggle={() => setAllOpen((v) => !v)}
            rail={rail}
            railOpen={railList === 'all'}
            onRailOpenChange={(open) => setRailList(open ? 'all' : null)}
            // Every chat: the rail has no "Show older chats", and its popover scrolls.
            railContent={renderRailList(unpinned, 'No conversations yet')}
            action={<LabelFilter value={labelFilter} onChange={setLabelFilter} usage="session" compact />}
            fill
            listClassName="pb-2"
          >
            {loading ? (
              <SessionListSkeleton rows={8} groups label="Loading conversations" />
            ) : sessions.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-4 py-12">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-sidebar-accent">
                  <MessageSquare className="h-6 w-6 text-muted-foreground" />
                </div>
                <p className="text-sm text-muted-foreground text-center">
                  {filtered ? 'No conversations match your filters' : 'No conversations yet'}
                </p>
                {filtered && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={clearFilters}
                    className="mt-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    Clear filters
                  </Button>
                )}
              </div>
            ) : (
              <>
                {renderGrouped(listedUnpinned)}
                {!filtered && olderCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowOlder((v) => !v)}
                    aria-expanded={showOlder}
                    className="mx-2 mt-2 flex w-[calc(100%-1rem)] items-center gap-1.5 rounded-lg py-1.5 pl-[38px] pr-3 text-left text-xs font-medium text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                  >
                    {showOlder ? 'Show fewer chats' : 'Show older chats'}
                    <ChevronDown aria-hidden className={cn('size-3.5 transition-transform', showOlder && 'rotate-180')} />
                  </button>
                )}
              </>
            )}
          </SidebarSection>
          {rail && <div className="flex-1" />}

          {/* The org menu holds Settings, beside the org's own settings; a user
              who can't switch orgs gets Settings as a row instead. */}
          <div className="flex shrink-0 flex-col gap-0.5 border-t p-2">
            <OrgSwitcher
              variant="sidebar"
              collapsed={rail}
              onNavigate={handleNavigate}
              fallback={
                <SidebarNavLink href="/settings" onClick={handleNavigate} icon={<Settings2 aria-hidden />} label="Settings" collapsed={rail} />
              }
            />
          </div>
        </div>

        {isOpen && !isMobile && (
          <div
            {...resizeHandleProps}
            className="absolute inset-y-0 right-0 z-10 w-1.5 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:right-0 after:w-0.5 after:bg-primary after:opacity-0 after:transition-opacity hover:after:opacity-100 focus-visible:after:opacity-100 data-resizing:after:opacity-100 max-md:hidden"
          />
        )}
      </nav>

      <HistorySearchDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
        formatDate={formatDate}
        labelIds={labelFilter}
        onClearLabelFilter={() => setLabelFilter([])}
        onNavigate={() => {
          setSearchOpen(false);
          handleNavigate();
        }}
        onAsk={(prompt) => {
          setSearchOpen(false);
          askQuery(prompt);
          router.push('/');
          handleNavigate();
        }}
      />

      {/* Backdrop for the overlay variant only. */}
      {isMobile && isOpen && (
        <div
          aria-hidden
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
          onClick={() => setOpen(false)}
        />
      )}
    </>
  );
}
