'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bookmark } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { PublicDashboardSummary } from '@/types';
import { DashboardCard } from './DashboardCard';
import { LabelFilter } from '@/components/labels/LabelFilter';
import { TabToolbar, tabsToolbarSearchClassName } from '@/components/layout/TabsToolbar';

export function BookmarksTab() {
  const [dashboards, setDashboards] = useState<PublicDashboardSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (search: string, labelIds: string[]) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (labelIds.length) params.set('labels', labelIds.join(','));
      const qs = params.toString();
      const res = await fetch(`/api/dashboards/bookmarks${qs ? `?${qs}` : ''}`);
      const data = await res.json();
      setDashboards(Array.isArray(data) ? data : []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  // Label changes apply immediately; typing is debounced.
  useEffect(() => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

    if (searchQuery.trim()) {
      searchTimeoutRef.current = setTimeout(() => load(searchQuery, labelFilter), 300);
    } else {
      load('', labelFilter);
    }

    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [searchQuery, labelFilter, load]);

  const handleBookmarkChange = useCallback((_id: string, bookmarked: boolean) => {
    if (!bookmarked) {
      setDashboards((prev) => prev.filter((d) => d.id !== _id));
    }
  }, []);

  const filtering = searchQuery.trim().length > 0 || labelFilter.length > 0;

  return (
    <div className="space-y-4">
      <TabToolbar>
        <SearchInput
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search..."
          aria-label="Search bookmarks or labels"
          className={tabsToolbarSearchClassName()}
        />
        <LabelFilter value={labelFilter} onChange={setLabelFilter} usage="dashboard" />
      </TabToolbar>

      {loading ? (
        <div className="text-muted-foreground text-sm">Loading...</div>
      ) : dashboards.length === 0 && filtering ? (
        <div className="text-center py-16 space-y-2">
          <p className="text-muted-foreground">No bookmarks match your filters.</p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchQuery('');
              setLabelFilter([]);
            }}
          >
            Clear filters
          </Button>
        </div>
      ) : dashboards.length === 0 ? (
        <div className="text-center py-16 space-y-4">
          <Bookmark className="h-12 w-12 mx-auto text-muted-foreground/40" />
          <p className="text-muted-foreground">No bookmarked dashboards</p>
          <p className="text-sm text-muted-foreground/60">
            Bookmark dashboards from the Explore tab to save them here
          </p>
        </div>
      ) : (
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
                is_bookmarked: true,
                labels: d.labels,
              }}
              variant="public"
              onBookmarkChange={handleBookmarkChange}
            />
          ))}
        </div>
      )}
    </div>
  );
}
