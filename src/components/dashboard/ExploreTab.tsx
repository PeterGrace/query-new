'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { SearchInput } from '@/components/ui/search-input';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { PublicDashboardSummary } from '@/types';
import { DashboardCard } from './DashboardCard';
import { LabelFilter } from '@/components/labels/LabelFilter';
import { TabToolbar, tabsToolbarSearchClassName } from '@/components/layout/TabsToolbar';

const PAGE_LIMIT = 50;

export function ExploreTab() {
  const [dashboards, setDashboards] = useState<PublicDashboardSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchPublic = useCallback(async (
    search: string,
    labelIds: string[],
    offset: number,
    append: boolean,
  ) => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (labelIds.length) params.set('labels', labelIds.join(','));
    params.set('limit', String(PAGE_LIMIT));
    params.set('offset', String(offset));
    try {
      const res = await fetch(`/api/dashboards/public?${params.toString()}`);
      if (!res.ok) throw new Error('Failed');
      const data: { dashboards: PublicDashboardSummary[]; has_more: boolean } = await res.json();
      setDashboards((prev) => (append ? [...prev, ...data.dashboards] : data.dashboards));
      setHasMore(data.has_more);
    } catch {
      if (!append) setDashboards([]);
      setHasMore(false);
    }
  }, []);

  // Initial load + debounced search
  useEffect(() => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

    const run = async () => {
      setIsSearching(searchQuery.trim().length > 0);
      if (dashboards.length === 0) setLoading(true);
      await fetchPublic(searchQuery, labelFilter, 0, false);
      setIsSearching(false);
      setLoading(false);
    };

    if (searchQuery.trim()) {
      searchTimeoutRef.current = setTimeout(run, 300);
    } else {
      run();
    }

    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, labelFilter, fetchPublic]);

  const handleLoadMore = async () => {
    setLoadingMore(true);
    await fetchPublic(searchQuery, labelFilter, dashboards.length, true);
    setLoadingMore(false);
  };

  return (
    <div className="space-y-4">
      <TabToolbar>
        <SearchInput
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search..."
          aria-label="Search public dashboards or labels"
          className={tabsToolbarSearchClassName()}
        >
          {isSearching && (
            <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground animate-spin" />
          )}
        </SearchInput>
        <LabelFilter value={labelFilter} onChange={setLabelFilter} usage="dashboard" />
      </TabToolbar>

      {loading ? (
        <div className="text-muted-foreground text-sm">Loading...</div>
      ) : dashboards.length === 0 ? (
        <div className="text-center py-16 space-y-2">
          <p className="text-muted-foreground">
            {searchQuery.trim() || labelFilter.length > 0
              ? 'No public dashboards match your filters.'
              : 'No public dashboards yet.'}
          </p>
          {!searchQuery.trim() && labelFilter.length === 0 && (
            <p className="text-sm text-muted-foreground/60">
              Share one of your own dashboards to see it here.
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {dashboards.map((d) => (
              <DashboardCard
                key={d.id}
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
                  labels: d.labels,
                }}
                variant="public"
              />
            ))}
          </div>
          {hasMore && (
            <div className="flex justify-center pt-4">
              <Button variant="outline" onClick={handleLoadMore} disabled={loadingMore}>
                {loadingMore ? 'Loading...' : 'Load more'}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
