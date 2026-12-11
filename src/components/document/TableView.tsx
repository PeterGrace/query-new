'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { TableData } from '@/types';

interface TableViewProps {
  data: TableData;
}

// Above this many rows the table windows its DOM instead of rendering every row.
// A dashboard table can legitimately carry tens of thousands of rows (every
// classified prompt, say); at ~4 nodes per cell that is enough DOM to lock the
// renderer for seconds on load. Small tables keep the simple path so they are
// not subject to the fixed row height windowing requires.
const VIRTUALIZE_ABOVE = 250;
const ROW_HEIGHT = 33; // must match the rendered row height or scrolling drifts
const OVERSCAN = 10;

export function TableView({ data }: TableViewProps) {
  if (!data.rows || data.rows.length === 0) {
    return (
      <div className="text-center text-muted-foreground py-8">
        No data to display
      </div>
    );
  }

  if (data.rows.length > VIRTUALIZE_ABOVE || data.filterColumns?.length || data.searchColumn) {
    return <VirtualTableView data={data} />;
  }

  return (
    // A plain scroll container, not `ScrollArea`: the horizontal `ScrollBar`
    // below was nested inside the Radix viewport, so it rendered as *content*
    // and never actually controlled anything. Native overflow also gives touch
    // devices momentum scrolling for free.
    <div className="h-full overflow-auto overscroll-contain">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b bg-muted/50">
            {data.columns.map((column) => (
              <th
                key={column}
                className="px-2.5 py-2 text-left font-medium text-muted-foreground whitespace-nowrap"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row, i) => (
            <tr key={i} className="border-b hover:bg-muted/30">
              {data.columns.map((column) => (
                <td key={column} className="px-2.5 py-2 whitespace-nowrap">
                  {formatCellValue(row[column])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="text-xs text-muted-foreground text-center py-2">
        {data.rows.length} rows
      </div>
    </div>
  );
}

/**
 * Renders only the rows currently in view, padded above and below by a spacer
 * row so the scrollbar still reflects the full dataset. Uses a plain scroll
 * container rather than ScrollArea because windowing needs the scroll offset
 * and the viewport height directly.
 */
function VirtualTableView({ data }: TableViewProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(400);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  // One expanded row at a time, shown in a panel below the table rather than
  // inline. Windowing assumes a fixed ROW_HEIGHT, and a variable-height inline
  // row would desynchronise the scroll offset from the spacer padding.
  const [detail, setDetail] = useState<{ id: string; text: string; note?: string } | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const expandable = data.expandable;
  // The endpoint comes from widget config, so constrain it to a same-origin API
  // path rather than letting a config value drive an arbitrary fetch.
  const endpointOk =
    !!expandable && /^\/api\/[A-Za-z0-9\-_/]*$/.test(expandable.endpoint);

  async function loadFull(rowId: string) {
    if (!expandable || !endpointOk) return;
    if (detail?.id === rowId) {
      setDetail(null);
      return;
    }
    setLoadingId(rowId);
    try {
      const base = expandable.endpoint.replace(/\/$/, '');
      const res = await fetch(`${base}/${encodeURIComponent(rowId)}`);
      const body = await res.json();
      if (!res.ok) {
        setDetail({ id: rowId, text: `Could not load: ${body.error ?? res.status}` });
      } else {
        setDetail({
          id: rowId,
          text: String(body.text ?? ''),
          // Be explicit that the stored copy is itself capped.
          note: body.truncated
            ? `showing first ${body.storedChars.toLocaleString()} of ${body.fullChars.toLocaleString()} characters`
            : `${body.storedChars.toLocaleString()} characters (complete)`,
        });
      }
    } catch (err) {
      setDetail({ id: rowId, text: `Could not load: ${(err as Error).message}` });
    } finally {
      setLoadingId(null);
    }
  }

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setViewportHeight(el.clientHeight));
    observer.observe(el);
    setViewportHeight(el.clientHeight);
    return () => observer.disconnect();
  }, []);

  // Memoised so its identity is stable across renders and can be a dependency
  // below; `data.filterColumns ?? []` allocates a new array every render.
  const filterColumns = useMemo(() => data.filterColumns ?? [], [data.filterColumns]);

  // Options come from the full dataset, not the filtered view, so choosing one
  // filter never empties another's dropdown.
  const options = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const col of filterColumns) {
      out[col] = [...new Set(data.rows.map((r) => String(r[col] ?? '')))].sort();
    }
    return out;
  }, [data.rows, filterColumns]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const active = Object.entries(selected).filter(([, v]) => v);
    if (!active.length && !term) return data.rows;
    return data.rows.filter((r) => {
      for (const [col, val] of active) {
        if (String(r[col] ?? '') !== val) return false;
      }
      if (term && data.searchColumn) {
        return String(r[data.searchColumn] ?? '').toLowerCase().includes(term);
      }
      return true;
    });
  }, [data.rows, data.searchColumn, selected, search]);

  const total = rows.length;
  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const last = Math.min(total, first + Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2);
  const padTop = first * ROW_HEIGHT;
  const padBottom = (total - last) * ROW_HEIGHT;

  const hasControls = filterColumns.length > 0 || Boolean(data.searchColumn);

  return (
    <div className="flex h-full flex-col">
      {hasControls && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-2.5 py-2">
          {data.searchColumn && (
            <input
              type="search"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setScrollTop(0); viewportRef.current?.scrollTo({ top: 0 }); }}
              placeholder={`Search ${data.searchColumn.toLowerCase()}…`}
              className="h-9 min-w-40 flex-1 rounded border bg-background px-2 text-base outline-none focus:ring-1 focus:ring-ring md:h-7 md:text-xs"
            />
          )}
          {filterColumns.map((col) => (
            <select
              key={col}
              value={selected[col] ?? ''}
              onChange={(e) => {
                setSelected((s) => ({ ...s, [col]: e.target.value }));
                setScrollTop(0);
                viewportRef.current?.scrollTo({ top: 0 });
              }}
              className="h-9 max-w-52 rounded border bg-background px-1.5 text-base outline-none focus:ring-1 focus:ring-ring md:h-7 md:text-xs"
            >
              <option value="">All {col.toLowerCase()}</option>
              {options[col]?.map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          ))}
          {(search || Object.values(selected).some(Boolean)) && (
            <button
              type="button"
              onClick={() => { setSelected({}); setSearch(''); setScrollTop(0); viewportRef.current?.scrollTo({ top: 0 }); }}
              className="h-9 rounded border px-3 text-xs text-muted-foreground hover:bg-muted md:h-7 md:px-2"
            >
              Clear
            </button>
          )}
        </div>
      )}
      <div
        ref={viewportRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-auto"
      >
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-background">
            <tr className="border-b bg-muted/50">
              {data.columns.map((column) => (
                <th
                  key={column}
                  className="px-2.5 py-2 text-left font-medium text-muted-foreground whitespace-nowrap"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {padTop > 0 && (
              <tr aria-hidden>
                <td colSpan={data.columns.length} style={{ height: padTop, padding: 0, border: 0 }} />
              </tr>
            )}
            {rows.slice(first, last).map((row, i) => {
              const rowId = expandable ? String(row[expandable.idColumn] ?? '') : '';
              const isOpen = !!rowId && detail?.id === rowId;
              return (
                <tr
                  key={first + i}
                  className={`border-b hover:bg-muted/30 ${isOpen ? 'bg-muted/40' : ''}`}
                  style={{ height: ROW_HEIGHT }}
                >
                  {data.columns.map((column) => {
                    const isExpandCol = expandable?.column === column && endpointOk && rowId;
                    return (
                      <td
                        key={column}
                        className="px-2.5 py-2 whitespace-nowrap overflow-hidden text-ellipsis max-w-[24ch] sm:max-w-[60ch]"
                      >
                        {isExpandCol ? (
                          <button
                            type="button"
                            onClick={() => loadFull(rowId)}
                            title="Show the full text"
                            className="max-w-full truncate text-left hover:underline"
                          >
                            <span className="mr-1 text-muted-foreground">
                              {loadingId === rowId ? '…' : isOpen ? '▾' : '▸'}
                            </span>
                            {formatCellValue(row[column])}
                          </button>
                        ) : (
                          formatCellValue(row[column])
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {padBottom > 0 && (
              <tr aria-hidden>
                <td colSpan={data.columns.length} style={{ height: padBottom, padding: 0, border: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {detail && (
        <div className="max-h-56 shrink-0 overflow-auto border-t bg-muted/30 px-3 py-2">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{detail.note ?? ''}</span>
            <button
              type="button"
              onClick={() => setDetail(null)}
              className="rounded border px-1.5 text-xs text-muted-foreground hover:bg-muted"
            >
              Close
            </button>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm">{detail.text}</p>
        </div>
      )}
      <div className="shrink-0 text-xs text-muted-foreground text-center py-2">
        {total === data.rows.length
          ? `${total.toLocaleString()} rows`
          : `${total.toLocaleString()} of ${data.rows.length.toLocaleString()} rows`}
      </div>
    </div>
  );
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '-';
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
}
