'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import type { DiffHunk } from '@/lib/org-config/diff';
import type {
  DashboardVersionDiffResponse,
  SnapshotFieldDiff,
  WidgetChangeStatus,
} from '@/lib/dashboard/version-diff';

type VersionDiffAgainst = 'previous' | 'current';

interface DashboardVersionChangesProps {
  dashboardId: string;
  versionId: string;
  versionNumber: number;
}

const STATUS_LABEL: Record<WidgetChangeStatus, string> = {
  added: 'Added',
  removed: 'Removed',
  changed: 'Changed',
};

const STATUS_CLASS: Record<WidgetChangeStatus, string> = {
  added: 'text-green-700 dark:text-green-400',
  removed: 'text-red-700 dark:text-red-400',
  changed: 'text-amber-700 dark:text-amber-400',
};

/** One version's changes in the history sheet, against the version before it or the live dashboard. */
export function DashboardVersionChanges({ dashboardId, versionId, versionNumber }: DashboardVersionChangesProps) {
  const [against, setAgainst] = useState<VersionDiffAgainst>('previous');
  const [result, setResult] = useState<{ key: string; data?: DashboardVersionDiffResponse; error?: string } | null>(null);
  const key = `${versionId}:${against}`;

  useEffect(() => {
    // Only the answer for the current choice may land, so a slow one can't replace a later one.
    let current = true;
    fetch(`/api/dashboards/${dashboardId}/versions/${versionId}/diff?against=${against}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? 'Could not load the changes');
        if (current) setResult({ key, data: data as DashboardVersionDiffResponse });
      })
      .catch((err: unknown) => {
        if (current) setResult({ key, error: err instanceof Error ? err.message : 'Could not load the changes' });
      });
    return () => {
      current = false;
    };
  }, [dashboardId, versionId, against, key]);

  const loaded = result?.key === key ? result : null;
  const data = loaded?.data;

  return (
    <section className="mt-3 space-y-3 border-t pt-3" aria-label={`Changes in version ${versionNumber}`}>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        Compared with
        <select
          value={against}
          onChange={(e) => setAgainst(e.target.value as VersionDiffAgainst)}
          className="h-7 rounded-md border bg-background px-2 text-xs text-foreground"
        >
          <option value="previous">the version before it</option>
          <option value="current">the current dashboard</option>
        </select>
      </label>

      {!loaded && <p className="text-xs text-muted-foreground">Loading…</p>}
      {loaded?.error && (
        <p role="alert" className="text-xs text-destructive">
          {loaded.error}
        </p>
      )}
      {data && (
        <>
          <p className="text-xs text-muted-foreground">
            {against === 'current'
              ? `What restoring version ${versionNumber} would change in the current dashboard.`
              : data.against
                ? `What version ${versionNumber} changed from version ${data.against.version_number}.`
                : `Version ${versionNumber} is the oldest kept: everything in it is new.`}
          </p>
          {data.diff.dashboard.length === 0 && data.diff.widgets.length === 0 ? (
            <p className="text-sm text-muted-foreground">No differences.</p>
          ) : (
            <div className="space-y-3">
              {data.diff.dashboard.length > 0 && (
                <ChangeGroup title="Dashboard" fields={data.diff.dashboard} />
              )}
              {data.diff.widgets.map((w) => (
                <ChangeGroup key={w.id} title={w.title || `Untitled ${w.type}`} status={w.status} fields={w.fields} />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ChangeGroup({ title, status, fields }: { title: string; status?: WidgetChangeStatus; fields: SnapshotFieldDiff[] }) {
  return (
    <div className="overflow-hidden rounded-md border" role="group" aria-label={title}>
      <div className="flex items-center gap-2 border-b bg-muted/50 px-3 py-1.5 text-xs">
        <span className="min-w-0 truncate font-medium">{title}</span>
        {status && <span className={cn('shrink-0 font-medium', STATUS_CLASS[status])}>{STATUS_LABEL[status]}</span>}
      </div>
      <div className="divide-y">
        {fields.map((field) => (
          <FieldChanges key={field.key} field={field} />
        ))}
      </div>
    </div>
  );
}

function hunkHeader(h: DiffHunk): string {
  return `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`;
}

function FieldChanges({ field }: { field: SnapshotFieldDiff }) {
  return (
    <div role="group" aria-label={field.label}>
      <div className="flex items-center gap-3 px-3 py-1 text-xs">
        <span className="font-medium">{field.label}</span>
        <span className="text-green-700 dark:text-green-400">+{field.added}</span>
        <span className="text-red-700 dark:text-red-400">-{field.removed}</span>
      </div>
      <pre className="max-h-80 overflow-auto text-[11px] leading-5">
        {field.hunks.map((hunk) => (
          <div key={hunkHeader(hunk)}>
            <div className="bg-muted/30 px-3 text-muted-foreground">{hunkHeader(hunk)}</div>
            {hunk.lines.map((line, i) => (
              <div
                key={i}
                className={cn('px-3', line.kind === 'add' && 'bg-green-500/10', line.kind === 'remove' && 'bg-red-500/10')}
              >
                {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                {line.text}
              </div>
            ))}
          </div>
        ))}
      </pre>
    </div>
  );
}
