'use client';

import { useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, clampSidebarWidth } from '@/lib/sidebar';

/**
 * Resizing the expanded history panel from a handle on its right edge: drag,
 * arrow keys (Shift for bigger steps), Home/End for the bounds, double-click for
 * the default. Returns the props for the handle.
 *
 * A drag writes `--sidebar-width` straight onto the panel and commits to the
 * sidebar context once, on release: committing every pointermove re-rendered
 * every useSidebar consumer each frame.
 */
export function useSidebarResize({
  panelRef,
  width,
  setWidth,
}: {
  panelRef: RefObject<HTMLElement | null>;
  width: number;
  setWidth: (width: number, persist?: boolean) => void;
}) {
  const [resizing, setResizing] = useState(false);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const panel = panelRef.current;
    const left = panel?.getBoundingClientRect().left ?? 0;
    let last = width;
    handle.setPointerCapture(e.pointerId);
    setResizing(true);
    const move = (ev: globalThis.PointerEvent) => {
      last = clampSidebarWidth(ev.clientX - left);
      panel?.style.setProperty('--sidebar-width', `${last}px`);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      setResizing(false);
      // A click without a drag leaves the width, and its cookie, alone.
      if (last !== width) setWidth(last, true);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === 'ArrowLeft') setWidth(width - step, true);
    else if (e.key === 'ArrowRight') setWidth(width + step, true);
    else if (e.key === 'Home') setWidth(SIDEBAR_MIN_WIDTH, true);
    else if (e.key === 'End') setWidth(SIDEBAR_MAX_WIDTH, true);
    else return;
    e.preventDefault();
  };

  return {
    resizing,
    handleProps: {
      role: 'separator' as const,
      'aria-orientation': 'vertical' as const,
      'aria-label': 'Resize history',
      'aria-controls': 'chat-history',
      'aria-valuemin': SIDEBAR_MIN_WIDTH,
      'aria-valuemax': SIDEBAR_MAX_WIDTH,
      'aria-valuenow': width,
      tabIndex: 0,
      title: 'Drag to resize',
      'data-resizing': resizing || undefined,
      onPointerDown,
      onKeyDown,
      onDoubleClick: () => setWidth(SIDEBAR_DEFAULT_WIDTH, true),
    },
  };
}
