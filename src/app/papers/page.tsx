'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FileText } from 'lucide-react';
import { ListPageFrame, ListPageHeader } from '@/components/layout/ListPage';
import { TabsToolbarRow, tabsToolbarSearchClassName } from '@/components/layout/TabsToolbar';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SearchInput } from '@/components/ui/search-input';
import { Button } from '@/components/ui/button';
import { PaperCard } from '@/components/paper/PaperCard';
import { NewPaperButton } from '@/components/paper/NewPaperButton';
import { LabelFilter } from '@/components/labels/LabelFilter';
import type { PaperSummary } from '@/lib/paper/types';

const TABS = ['all', 'mine', 'shared'] as const;
type Tab = (typeof TABS)[number];

export default function PapersPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const tabParam = searchParams.get('tab');
  const tab: Tab = TABS.includes(tabParam as Tab) ? (tabParam as Tab) : 'all';
  const [papers, setPapers] = useState<PaperSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The latest request's number: an older response landing after a newer one is dropped.
  const latest = useRef(0);

  const load = useCallback(async (q: string, scope: Tab, labelIds: string[]) => {
    const request = ++latest.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ scope });
      if (q.trim()) params.set('q', q.trim());
      if (labelIds.length) params.set('labels', labelIds.join(','));
      const res = await fetch(`/api/papers?${params}`);
      const data = await res.json();
      if (request !== latest.current) return;
      setPapers(Array.isArray(data.papers) ? data.papers : []);
    } catch {
      if (request === latest.current) setPapers([]);
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => load(query, tab, labelFilter), query.trim() ? 250 : 0);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query, tab, labelFilter, load]);

  const filtering = !!query.trim() || labelFilter.length > 0;

  const onTabChange = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'all') params.delete('tab');
    else params.set('tab', value);
    const qs = params.toString();
    router.replace(`/papers${qs ? `?${qs}` : ''}`, { scroll: false });
  };

  const handleDelete = useCallback(async (id: string) => {
    const res = await fetch(`/api/papers/${id}`, { method: 'DELETE' });
    if (res.ok) setPapers((prev) => prev.filter((p) => p.id !== id));
  }, []);

  return (
    <ListPageFrame>
      <ListPageHeader page="papers" />

      <Tabs value={tab} onValueChange={onTabChange} className="w-full">
        <TabsToolbarRow
          tabs={
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="mine">Mine</TabsTrigger>
              <TabsTrigger value="shared">Shared with me</TabsTrigger>
            </TabsList>
          }
        >
          <SearchInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search..."
            aria-label="Search papers"
            className={tabsToolbarSearchClassName()}
          />
          <LabelFilter value={labelFilter} onChange={setLabelFilter} usage="paper" />
          <NewPaperButton />
        </TabsToolbarRow>
      </Tabs>

      {loading && papers.length === 0 ? (
        <div className="text-muted-foreground text-sm">Loading...</div>
      ) : papers.length === 0 && filtering ? (
        <div className="text-center py-16 space-y-2">
          <p className="text-muted-foreground">
            {query.trim() ? <>No papers match &ldquo;{query.trim()}&rdquo;{labelFilter.length > 0 && ' with these labels'}.</> : 'No papers have all these labels.'}
          </p>
          <Button variant="ghost" size="sm" onClick={() => { setQuery(''); setLabelFilter([]); }}>Clear filters</Button>
        </div>
      ) : papers.length === 0 ? (
        <div className="text-center py-16 space-y-4">
          <FileText className="h-12 w-12 mx-auto text-muted-foreground/40" />
          <p className="text-muted-foreground">{tab === 'shared' ? 'Nothing shared with you yet' : 'No papers yet'}</p>
          <p className="text-sm text-muted-foreground/60">Start a doc, invite your team, and ask query to pull in the numbers</p>
          <div className="flex justify-center"><NewPaperButton /></div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {papers.map((p) => (
            <PaperCard key={p.id} paper={p} onDelete={handleDelete} />
          ))}
        </div>
      )}
    </ListPageFrame>
  );
}
