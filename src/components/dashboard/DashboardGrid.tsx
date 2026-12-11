'use client';

import { useCallback, useMemo } from 'react';
import { DashboardWidget, DashboardLayoutConfig, DashboardTimeRange, WidgetPosition } from '@/types';
import { DashboardWidgetCard } from './DashboardWidget';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { useIsMobile } from '@/hooks/useIsMobile';

interface DashboardGridProps {
  widgets: DashboardWidget[];
  layoutConfig: DashboardLayoutConfig;
  onRemoveWidget: (widgetId: string) => void;
  onResizeWidget: (widgetId: string, position: WidgetPosition) => void;
  onReorderWidgets: (orderedIds: string[]) => void;
  onWidgetTimeRangeChange?: (widgetId: string, range: DashboardTimeRange) => void;
  onWidgetRebound?: (widgetId: string) => void;
  readOnly?: boolean;
  filterLoading?: boolean;
}

export function DashboardGrid({ widgets, layoutConfig, onRemoveWidget, onResizeWidget, onReorderWidgets, onWidgetTimeRangeChange, onWidgetRebound, readOnly = false, filterLoading = false }: DashboardGridProps) {
  // The column count is an inline style (it's data-driven), and inline styles
  // can't be overridden by a media query — so this one breakpoint decision has
  // to come from JS.
  const isMobile = useIsMobile();
  // Require a small drag distance before starting, so clicks still work
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    // Reordering was pointer-only, so it was unreachable by keyboard.
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Sort by sort_order then created_at for deterministic flow layout
  const sorted = useMemo(() =>
    [...widgets].sort((a, b) => {
      const orderDiff = a.sort_order - b.sort_order;
      if (orderDiff !== 0) return orderDiff;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    }),
    [widgets],
  );

  const sortedIds = useMemo(() => sorted.map((w) => w.id), [sorted]);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const oldIndex = sorted.findIndex((w) => w.id === active.id);
      const newIndex = sorted.findIndex((w) => w.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;

      // Build new order: remove from old position, insert at new
      const reordered = [...sorted];
      const [moved] = reordered.splice(oldIndex, 1);
      reordered.splice(newIndex, 0, moved);

      onReorderWidgets(reordered.map((w) => w.id));
    },
    [sorted, onReorderWidgets],
  );

  if (widgets.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        <div className="text-center space-y-2">
          <p className="text-lg">No widgets yet</p>
          <p className="text-sm">
            Use the chat to add charts, KPIs, and tables to your dashboard.
          </p>
          <p className="text-sm text-muted-foreground/60">
            Try: &quot;Add a chart showing monthly revenue&quot;
          </p>
        </div>
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={sortedIds} strategy={rectSortingStrategy}>
        <div
          data-dashboard-grid-scroll
          className="p-3 sm:p-4 overflow-auto h-full"
          style={{
            display: 'grid',
            // One column below md. The configured 12-column grid gives each
            // track ~18px on a 375px screen, so even the widest widget preset
            // (`span 3`) lands at ~77px — narrower than a single axis label.
            // `minmax(0, 1fr)` rather than `1fr`, which is `minmax(auto, 1fr)`
            // and lets a wide cell push its track past the container.
            gridTemplateColumns: isMobile
              ? 'minmax(0, 1fr)'
              : `repeat(${layoutConfig.columns}, minmax(0, 1fr))`,
            gap: '12px',
          }}
        >
          {sorted.map((widget) => (
            <DashboardWidgetCard
              key={widget.id}
              widget={widget}
              rowHeight={layoutConfig.rowHeight}
              readOnly={readOnly}
              loading={filterLoading && !!widget.query}
              onRemove={onRemoveWidget}
              onResize={onResizeWidget}
              onTimeRangeChange={onWidgetTimeRangeChange}
              onRebound={onWidgetRebound}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}
