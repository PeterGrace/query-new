'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

/**
 * The tab row of a list page (Papers, Apps, Dashboards): the tabs on the left,
 * the active tab's search and actions on the right, on one line at every
 * width. The row is a `toolbar` container, and its items step down as it
 * narrows rather than wrapping: below `@4xl` (56rem) button labels hide
 * (`TabsToolbarLabel`), below `@3xl` (48rem) the search shrinks to its glyph
 * until used (`tabsToolbarSearchClassName`), and past that the tabs scroll
 * (`TabsList` fades the edge it scrolls past). The toolbar fills the rest of
 * the line, so the search widening on focus takes the room left there. Pass
 * the `TabsList` as `tabs`; the toolbar is either `children` (state the page
 * owns) or, for tabs that own their search and filters, whatever the
 * `TabsContent`s passed as `panels` render in `<TabToolbar>`. `panels`
 * render after the row, as its siblings.
 */
export function TabsToolbarRow({ tabs, children, panels }: { tabs: ReactNode; children?: ReactNode; panels?: ReactNode }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <TabToolbarSlot.Provider value={slot}>
      <div className="@container/toolbar">
        {/* 16px between the tabs and the toolbar, so a focused search doesn't crowd the tabs. */}
        <div className="flex items-center gap-4">
          {/* Both sides give way: the tabs scroll down to 56px (a tab's
              start under the fade), the toolbar down to its min-content, which only its search
              lowers (to 80px open, 36px closed). So an open search on a phone
              keeps room to type and never pushes the tabs out of sight. */}
          <div className="min-w-14">{tabs}</div>
          <div ref={setSlot} className="flex grow items-center justify-end gap-2">
            {children}
          </div>
        </div>
      </div>
      {panels}
    </TabToolbarSlot.Provider>
  );
}

const TabToolbarSlot = createContext<HTMLElement | null>(null);

/** Renders a tab's own toolbar in the tab row above it. */
export function TabToolbar({ children }: { children: ReactNode }) {
  const slot = useContext(TabToolbarSlot);
  return slot ? createPortal(children, slot) : null;
}

/**
 * A toolbar button's text. Once the row is too narrow for labels it shows
 * `short` instead, or nothing (an icon-only button), and `children` stays the
 * button's accessible name. Outside a `TabsToolbarRow` it is plain text.
 */
export function TabsToolbarLabel({ children, short }: { children: ReactNode; short?: ReactNode }) {
  return (
    <>
      <span className="@max-4xl/toolbar:sr-only">{children}</span>
      {short != null && (
        <span aria-hidden className="hidden @max-4xl/toolbar:inline">
          {short}
        </span>
      )}
    </>
  );
}

/** An icon-only toolbar button stays square: 36px, the height of the row. */
export const tabsToolbarIconButtonClassName = '@max-4xl/toolbar:min-w-9';

/**
 * The toolbar's search. On a wide row: 160px until used, then growing into
 * the free space on its line, up to 280px. It grows by easing its
 * `max-width` rather than setting a width, and `contain: inline-size` with
 * the floor keeps its intrinsic width at the floor either way, so focusing
 * never pushes anything beside it. On a narrow row (below `@3xl`) it is just
 * its glyph until focused or holding a query, then opens to 176px.
 */
export function tabsToolbarSearchClassName(className?: string) {
  return cn(
    'min-w-0 shrink-0 grow basis-40 contain-inline-size transition-[max-width] duration-200 motion-reduce:transition-none',
    '@3xl/toolbar:min-w-40 @3xl/toolbar:max-w-40 @3xl/toolbar:focus-within:max-w-70',
    '@max-3xl/toolbar:min-w-9 @max-3xl/toolbar:max-w-9 @max-3xl/toolbar:shrink @max-3xl/toolbar:[&>svg]:left-2.5',
    '@max-3xl/toolbar:focus-within:max-w-44 @max-3xl/toolbar:has-[input:not(:placeholder-shown)]:max-w-44',
    '@max-3xl/toolbar:focus-within:min-w-20 @max-3xl/toolbar:has-[input:not(:placeholder-shown)]:min-w-20',
    // Collapsed, the field is a button: the glyph centred, no padding or
    // placeholder squeezed into 36px (the field's padding alone is wider).
    '@max-3xl/toolbar:[&_input]:pl-8.5 @max-3xl/toolbar:[&:not(:focus-within)_input]:pr-0',
    '@max-3xl/toolbar:[&:not(:focus-within)_input]:cursor-pointer @max-3xl/toolbar:[&:not(:focus-within)_input]:placeholder:text-transparent',
    className,
  );
}
