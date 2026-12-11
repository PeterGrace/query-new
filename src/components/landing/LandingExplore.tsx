'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronDown, ChevronUp } from 'lucide-react';
import type { PublicDashboardSummary, WorkflowSummary } from '@/types';
import { DashboardCard } from '@/components/dashboard/DashboardCard';
import { AppCard } from '@/components/apps/AppCard';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useLandingExplorePrefs, type LandingExploreTab } from '@/hooks/useLandingExplorePrefs';
import { promptTerms, scorePromptTerms } from '@/lib/prompt-terms';
import { orgVisibleApps } from '@/lib/workflow-app/org-apps';
import { cn } from '@/lib/utils';

const SEARCH_DEBOUNCE_MS = 300;
/** Per kind. The rest are on the Dashboards and Apps pages, linked from here. */
const HOME_LIMIT = 20;

const KINDS: LandingExploreTab[] = ['dashboards', 'apps'];
const NOUN: Record<LandingExploreTab, string> = { dashboards: 'dashboard', apps: 'app' };
const TAB_LABEL: Record<LandingExploreTab, string> = { dashboards: 'Dashboards', apps: 'Apps' };
const SEE_ALL: Record<LandingExploreTab, string> = {
  dashboards: '/dashboard?tab=explore',
  apps: '/workflows?tab=explore',
};

interface DashboardResults {
  items: PublicDashboardSummary[];
  hasMore: boolean;
  /** The prompt terms these results answer (space-joined), so the apps and the text never run ahead of the list. */
  search: string;
}

async function fetchDashboards(search: string, signal: AbortSignal): Promise<DashboardResults> {
  const params = new URLSearchParams({ limit: String(HOME_LIMIT) });
  if (search) params.set('prompt', search);
  const res = await fetch(`/api/dashboards/public?${params}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data: { dashboards: PublicDashboardSummary[]; has_more: boolean } = await res.json();
  return { items: data.dashboards, hasMore: data.has_more, search };
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

/** "1 app", "15 apps", "20+ dashboards". */
function countLabel(count: number, plus: boolean, kind: LandingExploreTab): string {
  return `${count}${plus ? '+' : ''} ${NOUN[kind]}${count === 1 && !plus ? '' : 's'}`;
}

/**
 * The home page's dashboards and apps, below the composer. While the user types
 * a prompt, both lists narrow to what already matches it, so a coworker opens
 * the one someone made instead of building it again. It can be collapsed to a
 * single line (remembered in this browser), and its header sticks under the
 * composer, so switching lists or hiding them never needs a scroll back up.
 * Renders nothing for an org with neither, so a new install's page is just the
 * composer and its setup steps.
 */
export function LandingExplore({ query = '', stickyTop = 0 }: { query?: string; stickyTop?: number }) {
  const [prefs, setPrefs] = useLandingExplorePrefs();
  // The unfiltered list, loaded once and never cancelled by typing: shown
  // without a prompt, counted by the collapsed line, and what says the org has
  // dashboards at all when a prompt matches none of them.
  const [baseline, setBaseline] = useState<DashboardResults | null>(null);
  // The latest prompt's matching dashboards.
  const [matches, setMatches] = useState<DashboardResults | null>(null);
  const [apps, setApps] = useState<WorkflowSummary[] | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  // Hide and Show are different buttons, so focus is carried from one to the
  // other; otherwise it drops to the page when the pressed one unmounts.
  const toggleRef = useRef<HTMLButtonElement>(null);
  const focusToggle = useRef(false);
  // Matched word by word: filler ("show me", "by the") neither narrows the
  // lists nor refetches them.
  const search = promptTerms(query).join(' ');

  useEffect(() => {
    const controller = new AbortController();
    fetchDashboards('', controller.signal)
      .then(setBaseline)
      .catch((err) => {
        // Without it, the apps show alone.
        if (!isAbort(err)) setBaseline({ items: [], hasMore: false, search: '' });
      });
    return () => controller.abort();
  }, []);

  // Typing is debounced; a cleared draft shows the baseline again at once.
  useEffect(() => {
    if (!search) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      // A failed search keeps what's shown.
      fetchDashboards(search, controller.signal).then(setMatches).catch(() => {});
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search]);

  useEffect(() => {
    if (!focusToggle.current) return;
    focusToggle.current = false;
    toggleRef.current?.focus();
  }, [prefs.collapsed]);

  // Apps have no server search: the list is small per org and the Apps page
  // filters it on the client too.
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/workflows', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      // What the org has published, as with the dashboards: every org-visible
      // app, the user's own and shared ones included.
      .then((data: Parameters<typeof orgVisibleApps>[0] | null) => setApps(orgVisibleApps(data ?? {})))
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setApps([]);
      });
    return () => controller.abort();
  }, []);

  // Kept in the list, not only in the card: hiding the section unmounts the
  // cards, and showing it again starts them from here.
  const handleBookmarkChange = useCallback(
    (id: string, is_bookmarked: boolean) => setApps((prev) => prev?.map((a) => (a.id === id ? { ...a, is_bookmarked } : a)) ?? prev),
    [],
  );

  if (!baseline || !apps) return null;
  // While a prompt's matches load, the last ones (or the full list) stay up.
  const dashboards = search && matches ? matches : baseline;

  // The apps answer the same terms as the dashboards shown, not the newer
  // draft, ranked the way the dashboards API ranks them.
  const shownSearch = dashboards.search;
  const terms = shownSearch ? shownSearch.split(' ') : [];
  const appMatches = terms.length
    ? apps
        .map((app) => ({ app, score: scorePromptTerms(terms, app.name, app.description) }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
        .map(({ app }) => app)
    : apps;

  const counts: Record<LandingExploreTab, number> = { dashboards: dashboards.items.length, apps: appMatches.length };
  // The dashboards API only says "there are more"; the apps are all here.
  const plus: Record<LandingExploreTab, boolean> = { dashboards: dashboards.hasMore, apps: false };
  const truncated: Record<LandingExploreTab, boolean> = { dashboards: dashboards.hasMore, apps: appMatches.length > HOME_LIMIT };

  const kinds = KINDS.filter((kind) =>
    kind === 'dashboards' ? baseline.items.length > 0 : apps.length > 0,
  );
  if (kinds.length === 0) return null;

  const matching = kinds.filter((kind) => counts[kind] > 0);
  // The saved tab, unless a search left it empty and the other list has matches.
  let tab = kinds.includes(prefs.tab) ? prefs.tab : kinds[0];
  if (shownSearch && counts[tab] === 0 && matching.length > 0) tab = matching[0];

  const matchSummary =
    matching.length === 0
      ? null
      : `${matching.map((kind) => countLabel(counts[kind], plus[kind], kind)).join(' and ')} ${
          matching.length === 1 && counts[matching[0]] === 1 && !plus[matching[0]] ? 'matches' : 'match'
        } your prompt`;

  if (prefs.collapsed) {
    const overview = `Explore · ${kinds
      .map((kind) =>
        kind === 'dashboards'
          ? countLabel(baseline.items.length, baseline.hasMore, kind)
          : countLabel(apps.length, false, kind),
      )
      .join(' · ')}`;
    return (
      <section aria-label="Explore" className="w-full px-6">
        <button
          ref={toggleRef}
          type="button"
          aria-expanded={false}
          onClick={() => {
            focusToggle.current = true;
            setPrefs({ collapsed: false });
          }}
          className="mx-auto flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <span aria-live="polite" className="truncate">
            {shownSearch && matchSummary ? matchSummary : overview}
          </span>
          <ChevronDown aria-hidden className="h-4 w-4 shrink-0" />
        </button>
      </section>
    );
  }

  const handleTabChange = (value: string) => {
    setPrefs({ tab: value as LandingExploreTab });
    // Deep in a long list (the header stuck), the other list starts at its top.
    const section = sectionRef.current;
    const header = headerRef.current;
    if (section && header && section.getBoundingClientRect().top < header.getBoundingClientRect().top - 1) {
      section.scrollIntoView({ block: 'start' });
    }
  };

  return (
    <section ref={sectionRef} aria-label="Explore" className="@container w-full px-6" style={{ scrollMarginTop: stickyTop }}>
      <Tabs value={tab} onValueChange={handleTabChange} className="gap-0">
        {/* Sticks under the composer. Its background fades out at the bottom,
            which is invisible at rest and eases the cards under it on scroll. */}
        <div
          ref={headerRef}
          className="sticky z-20 -mx-6 bg-linear-to-b from-background from-75% to-transparent px-6 pb-6 pt-2"
          style={{ top: stickyTop }}
        >
          <div className="mx-auto flex max-w-5xl items-center gap-2">
            {kinds.length > 1 ? (
              <TabsList aria-label="Explore" className="shrink-0">
                {kinds.map((kind) => (
                  <TabsTrigger key={kind} value={kind} disabled={!!shownSearch && counts[kind] === 0}>
                    {TAB_LABEL[kind]}
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {counts[kind]}
                      {plus[kind] && '+'}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            ) : (
              <h2 className="text-lg font-semibold">Explore {TAB_LABEL[kinds[0]].toLowerCase()}</h2>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
                <Link href={SEE_ALL[tab]}>See all</Link>
              </Button>
              {/* Icon-only on a phone, so both tabs keep their room. */}
              <Button
                variant="ghost"
                size="sm"
                ref={toggleRef}
                aria-label="Hide"
                aria-expanded
                onClick={() => {
                  focusToggle.current = true;
                  setPrefs({ collapsed: true });
                }}
                className="text-muted-foreground"
              >
                <span aria-hidden className="hidden @sm:inline">Hide</span>
                <ChevronUp aria-hidden className="h-4 w-4" />
              </Button>
            </div>
          </div>
          {shownSearch && (
            <p aria-live="polite" className="mx-auto mt-2 max-w-5xl text-sm text-muted-foreground">
              {matchSummary
                ? `${matchSummary}: open one before creating a new one`
                : 'Nothing existing matches your prompt. Send it to create something new.'}
            </p>
          )}
        </div>

        {matching.length > 0 &&
          kinds.map((kind) => (
            <TabsContent key={kind} value={kind} className="mt-0">
              {kind === 'dashboards' ? (
                <CardGrid count={counts.dashboards}>
                  {dashboards.items.map((d) => (
                    <DashboardCard
                      key={d.id}
                      layout="row"
                      dashboard={{
                        id: d.id,
                        title: d.title,
                        description: d.description,
                        thumbnail: d.thumbnail,
                        updated_at: d.updated_at,
                        author: d.author,
                        widget_count: d.widget_count,
                        bookmark_count: d.bookmark_count,
                        certified_by: d.certified_by,
                        certified_at: d.certified_at,
                        is_bookmarked: d.is_bookmarked,
                      }}
                      variant="public"
                    />
                  ))}
                </CardGrid>
              ) : (
                <CardGrid count={Math.min(counts.apps, HOME_LIMIT)}>
                  {appMatches.slice(0, HOME_LIMIT).map((app) => (
                    <AppCard key={app.id} app={app} layout="row" variant="public" onBookmarkChange={handleBookmarkChange} />
                  ))}
                </CardGrid>
              )}
              {truncated[kind] && (
                <div className="mt-6 text-center">
                  <Link
                    href={SEE_ALL[kind]}
                    className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    See all {TAB_LABEL[kind].toLowerCase()}
                    <ArrowRight aria-hidden className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </TabsContent>
          ))}
      </Tabs>
    </section>
  );
}

/** Two to a row once the column is wide enough for the screenshot to stay legible; a lone card is centred at a row card's width. */
function CardGrid({ count, children }: { count: number; children: ReactNode }) {
  return (
    // grid-cols-1 (minmax(0, 1fr)): an implicit column grows to the row card's
    // min-content and ran past a phone's edge.
    <div className={cn('mx-auto grid w-full grid-cols-1 gap-5', count === 1 ? 'max-w-2xl' : 'max-w-5xl @3xl:grid-cols-2')}>
      {children}
    </div>
  );
}
