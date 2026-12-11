'use client';

import { useState, useEffect } from 'react';
import { formatDistanceToNow, format } from 'date-fns';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ChevronDown, ChevronRight, AlertTriangle, CheckCircle2, XCircle, Clock } from 'lucide-react';
import { ConnectionBadge } from '@/components/sql/ConnectionBadge';

interface ScheduledQueryRun {
  id: string;
  status: string;
  resultRowCount: number | null;
  resultSnapshot: Record<string, unknown>[] | null;
  resultColumns: string[] | null;
  reportSql: string | null;
  checkResultRowCount: number | null;
  thresholdMetric: string | null;
  thresholdTriggered: boolean | null;
  thresholdActualValue: string | null;
  error: string | null;
  durationMs: number | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string | null;
  /** Null for runs from before checks. */
  checkLabel: string | null;
  /** The result (the report's, for a report run) was cut at the row cap: resultRowCount is the rows it kept. */
  resultTruncated: boolean;
  /** A report run's check result was cut there: a row_count value is the rows it kept. */
  checkResultTruncated: boolean;
}

/** A count read off a result cut at the row cap (the stored count, the rows it kept) is a floor, not the total. */
function countText(value: number | string, truncated: boolean): string {
  return truncated ? `more than ${Number(value).toLocaleString('en-US')}` : String(value);
}

interface Props {
  queryId: string;
  queryName: string;
  /** The connection the query runs on (W.8); null or absent: the org's default, not named. */
  connectionId?: string | null;
  open: boolean;
  onClose: () => void;
}

const STATUS_ICONS: Record<string, React.ReactNode> = {
  completed: <CheckCircle2 className="w-4 h-4 text-green-500" />,
  failed: <XCircle className="w-4 h-4 text-destructive" />,
  running: <Clock className="w-4 h-4 text-blue-500 animate-spin" />,
  pending: <Clock className="w-4 h-4 text-muted-foreground" />,
};

function statusVariant(status: string): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'completed') return 'default';
  if (status === 'failed') return 'destructive';
  return 'secondary';
}

function RunRow({ run, showCheck }: { run: ScheduledQueryRun; showCheck: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const isReport = run.status === 'completed' && !!run.reportSql;
  // The threshold read the check's result: a report run's check, any other run's own.
  const valueCut = run.thresholdMetric === 'row_count' && (isReport ? run.checkResultTruncated : run.resultTruncated);

  return (
    <div className="border-b last:border-b-0">
      <button
        className="w-full flex items-start gap-3 px-4 py-3 hover:bg-muted/40 transition-colors text-left"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="mt-0.5">{STATUS_ICONS[run.status] ?? STATUS_ICONS.pending}</span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            {showCheck && run.checkLabel && (
              <Badge variant="outline" className="text-xs">{run.checkLabel}</Badge>
            )}
            <Badge variant={statusVariant(run.status)} className="text-xs capitalize">
              {run.status}
            </Badge>
            {run.thresholdTriggered && (
              <Badge variant="destructive" className="text-xs gap-1">
                <AlertTriangle className="w-3 h-3" />
                Threshold
              </Badge>
            )}
            {run.resultRowCount !== null && (
              <span className="text-xs text-muted-foreground">{countText(run.resultRowCount, run.resultTruncated)} {isReport ? 'report rows' : 'rows'}</span>
            )}
            {run.durationMs !== null && (
              <span className="text-xs text-muted-foreground">{run.durationMs}ms</span>
            )}
            {run.thresholdActualValue !== null && (
              <span className="text-xs text-muted-foreground">
                value: {valueCut ? countText(run.thresholdActualValue, true) : run.thresholdActualValue}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {run.createdAt
              ? formatDistanceToNow(new Date(run.createdAt), { addSuffix: true })
              : '—'}
          </p>
        </div>
        {expanded ? (
          <ChevronDown className="w-4 h-4 text-muted-foreground flex-shrink-0 mt-0.5" />
        ) : (
          <ChevronRight className="w-4 h-4 text-muted-foreground flex-shrink-0 mt-0.5" />
        )}
      </button>

      {expanded && (
        <div className="px-4 pb-4 space-y-3">
          {run.error && (
            // A completed run's error is a note (its report was skipped, its result cut at the row cap), not a failure.
            <div
              className={
                run.status === 'completed'
                  ? 'rounded bg-muted text-muted-foreground text-xs p-2 whitespace-pre-wrap break-words'
                  : 'rounded bg-destructive/10 text-destructive text-xs p-2 font-mono whitespace-pre-wrap break-words'
              }
            >
              {run.error}
            </div>
          )}
          {run.startedAt && (
            <p className="text-xs text-muted-foreground">
              Started: {format(new Date(run.startedAt), 'MMM d, yyyy HH:mm:ss')}
            </p>
          )}
          {run.resultSnapshot && run.resultColumns && run.resultSnapshot.length > 0 && (
            <div>
              <p className="text-xs font-medium mb-1">{isReport ? 'Report' : 'Result'} preview (first {run.resultSnapshot.length} rows)</p>
              <div className="overflow-x-auto rounded border text-xs">
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-muted/50">
                      {run.resultColumns.map((col) => (
                        <th key={col} className="px-2 py-1 text-left font-medium whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {run.resultSnapshot.slice(0, 10).map((row, i) => (
                      <tr key={i} className="border-t">
                        {run.resultColumns!.map((col) => (
                          <td key={col} className="px-2 py-1 whitespace-nowrap max-w-[200px] truncate">
                            {String(row[col] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function RunHistoryDrawer({ queryId, queryName, connectionId, open, onClose }: Props) {
  const [runs, setRuns] = useState<ScheduledQueryRun[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // Labels only tell runs apart when they come from more than one check.
  const showCheck = new Set(runs.map((r) => r.checkLabel).filter(Boolean)).size > 1;

  useEffect(() => {
    if (!open) return;
    // The list keys this drawer by queryId, so another query starts with no runs;
    // ignore drops this fetch's answer once it is stale (unmount, StrictMode).
    let ignore = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setFailed(false);
    fetch(`/api/scheduled-queries/${queryId}/runs?limit=25`)
      .then((r) => {
        if (!r.ok) throw new Error(`run history request failed: ${r.status}`);
        return r.json();
      })
      .then((d) => { if (!ignore) setRuns(d.runs ?? []); })
      .catch(() => { if (!ignore) { setRuns([]); setFailed(true); } })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [open, queryId]);

  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent className="w-full sm:w-[480px] sm:max-w-[480px] p-0 flex flex-col">
        <SheetHeader className="pl-4 pr-14 py-4 border-b min-w-0 shrink-0">
          <SheetTitle className="text-base truncate" title={queryName}>
            Run History: {queryName}
          </SheetTitle>
          <ConnectionBadge connectionId={connectionId} verb="Runs on" className="self-start" />
        </SheetHeader>
        <ScrollArea className="flex-1 min-h-0 overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-muted-foreground text-sm">
              Loading runs…
            </div>
          ) : failed ? (
            <div className="flex items-center justify-center py-12 text-destructive text-sm">
              Couldn&apos;t load run history
            </div>
          ) : runs.length === 0 ? (
            <div className="flex items-center justify-center py-12 text-muted-foreground text-sm">
              No runs yet
            </div>
          ) : (
            runs.map((run) => <RunRow key={run.id} run={run} showCheck={showCheck} />)
          )}
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
