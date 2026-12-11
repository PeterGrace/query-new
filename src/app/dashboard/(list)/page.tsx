'use client';

import { useSearchParams, useRouter } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ListPageFrame, ListPageHeader } from '@/components/layout/ListPage';
import { TabsToolbarRow } from '@/components/layout/TabsToolbar';
import { MyDashboardsTab } from '@/components/dashboard/MyDashboardsTab';
import { BookmarksTab } from '@/components/dashboard/BookmarksTab';
import { ExploreTab } from '@/components/dashboard/ExploreTab';

const VALID_TABS = ['mine', 'bookmarks', 'explore'] as const;

export default function DashboardListPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const tabParam = searchParams.get('tab');
  const activeTab = VALID_TABS.includes(tabParam as typeof VALID_TABS[number])
    ? (tabParam as typeof VALID_TABS[number])
    : 'mine';

  function onTabChange(value: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'mine') {
      params.delete('tab');
    } else {
      params.set('tab', value);
    }
    const qs = params.toString();
    router.replace(`/dashboard${qs ? `?${qs}` : ''}`, { scroll: false });
  }

  return (
    <ListPageFrame>
      <ListPageHeader page="dashboards" />

      <Tabs value={activeTab} onValueChange={onTabChange} className="w-full">
        {/* Each tab owns its search and filters and renders them in this row. */}
        <TabsToolbarRow
          tabs={
            <TabsList>
              <TabsTrigger value="mine">My Dashboards</TabsTrigger>
              <TabsTrigger value="bookmarks">Bookmarks</TabsTrigger>
              <TabsTrigger value="explore">Explore</TabsTrigger>
            </TabsList>
          }
          panels={
            <>
              <TabsContent value="mine" className="mt-8">
                <MyDashboardsTab />
              </TabsContent>
              <TabsContent value="bookmarks" className="mt-8">
                <BookmarksTab />
              </TabsContent>
              <TabsContent value="explore" className="mt-8">
                <ExploreTab />
              </TabsContent>
            </>
          }
        />
      </Tabs>
    </ListPageFrame>
  );
}
