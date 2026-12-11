'use client';

import { HistorySidebar } from '@/components/history/HistorySidebar';
import { useSidebar, useShowsHistory } from '@/hooks/useSidebar';

/**
 * The outermost shell, rendered once from the root layout. The history panel
 * has to live here rather than inside a page: pages remount on navigation, so
 * a panel inside one would tear down and refetch on every conversation click,
 * and would disappear entirely behind `loading.tsx` during the transition.
 */
export function AppFrame({ children }: { children: React.ReactNode }) {
  const { isOpen, isMobile } = useSidebar();
  const showHistory = useShowsHistory();

  return (
    // `flex-1 min-h-0` rather than a height of its own: the root layout owns the
    // viewport-height column so the admin banner can share it. Height there is
    // `dvh`, not `vh` — on mobile Safari `100vh` is the *large* viewport, which
    // parks the composer underneath the browser chrome.
    <div className="flex flex-1 min-h-0 overflow-x-clip bg-background">
      {/* Keep the panel first in DOM order. When the mobile overlay opens, the
          header button that opened it unmounts and focus falls to <body>; being
          first means the next Tab lands on "Close history" rather than
          somewhere behind the overlay. */}
      {showHistory && <HistorySidebar />}
      <div
        // The overlay variant covers the page, so keep what's underneath out
        // of reach — this is what a modal dialog's focus trap would have done.
        inert={showHistory && isOpen && isMobile}
        // Clipped here rather than only on `body`: the app's scrollers are all
        // inside this column, and an element with `overflow-y: auto` computes
        // `overflow-x` to `auto` as well — so a single over-wide child let the
        // user pan the whole UI sideways even though the document itself
        // couldn't scroll. Nested `overflow-x-auto` containers (code blocks,
        // wide tables) still scroll on their own.
        //
        // `clip` rather than `hidden` because that axis coupling is symmetric:
        // `overflow-x: hidden` with `overflow-y` unset makes `overflow-y`
        // compute to `auto`, turning this column into a vertical scroll
        // container — which would swallow future overflow into a nested
        // scrollbar instead of letting the child that owns scrolling handle it,
        // and would change the containing block for `position: sticky`.
        // `clip` is exempt from the coupling and creates no scroll container.
        className="flex flex-col flex-1 min-w-0 min-h-0 overflow-x-clip"
      >
        {children}
      </div>
    </div>
  );
}
