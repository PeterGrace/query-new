'use client';

import { useState, useEffect, useCallback } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { formatDistanceToNow } from 'date-fns';
import { Plus, Pencil, Trash2, History, Play, Pause, PlayCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ScheduledQueryModal, type StoredCheckFields } from './ScheduledQueryModal';
import { RunHistoryDrawer } from './RunHistoryDrawer';
import { ConnectionBadge } from '@/components/sql/ConnectionBadge';

type Check = StoredCheckFields & { id: string; label: string; lastRunAt: string | null; nextRunAt: string | null };

interface ScheduledQuery {
  id: string;
  name: string;
  description: string | null;
  sqlQuery: string;
  cronExpression: string;
  scheduleLabel: string;
  timezone: string;
  isActive: boolean;
  thresholdEnabled: boolean;
  thresholdMetric: string;
  thresholdColumn: string | null;
  thresholdOperator: string;
  thresholdValue: string;
  alertMessage: string | null;
  notifyEmail: boolean;
  slackChannels: string[];
  slackMentionUserIds: string[];
  slackNotifyAlways: boolean;
  slackNotifyOnThreshold: boolean;
  slackThreadingEnabled: boolean;
  slackIncludeData: boolean;
  slackAttachCsv: boolean;
  analysisInstructions: string | null;
  reportSqlQuery: string | null;
  /** The connection its check and report SQL run on (W.8); null: the org's default. */
  connectionId?: string | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string | null;
  /** Live checks by position. */
  checks: Check[];
}

/** The soonest next run and the newest last run among the checks (ISO strings sort by time), else the job's own. */
function runTimes(q: ScheduledQuery) {
  const next = (q.checks ?? []).map((c) => c.nextRunAt).filter((t): t is string => !!t).sort();
  const last = (q.checks ?? []).map((c) => c.lastRunAt).filter((t): t is string => !!t).sort();
  return { nextRunAt: next[0] ?? q.nextRunAt, lastRunAt: last.at(-1) ?? q.lastRunAt };
}

interface Props {
  /** A query whose run history opens once the list loads, as a notification links to it (scheduledQueryHistoryPath). */
  openHistoryFor?: string;
}

export function ScheduledQueryList({ openHistoryFor }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [queries, setQueries] = useState<ScheduledQuery[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduledQuery | null>(null);
  const [historyQuery, setHistoryQuery] = useState<ScheduledQuery | null>(null);
  // The link opens its history once per value, after the list loads, so a later
  // refetch doesn't reopen a closed drawer but a new link does.
  const [handledLink, setHandledLink] = useState<string | undefined>(undefined);
  if (!loading && openHistoryFor !== handledLink) {
    setHandledLink(openHistoryFor);
    const linked = openHistoryFor ? queries.find((q) => q.id === openHistoryFor) : undefined;
    if (linked) setHistoryQuery(linked);
  }

  const fetchQueries = useCallback(async () => {
    const res = await fetch('/api/scheduled-queries');
    if (res.ok) {
      const data = await res.json();
      setQueries(data.scheduledQueries ?? []);
    }
    setLoading(false);
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { fetchQueries(); }, [fetchQueries]);

  async function handleToggleActive(q: ScheduledQuery) {
    const res = await fetch(`/api/scheduled-queries/${q.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !q.isActive }),
    });
    if (!res.ok) {
      // Resume recomputes the next run, which fails on a stored zone the scheduler can't use.
      const err = await res.json().catch(() => ({}));
      alert(err.error ?? `Could not ${q.isActive ? 'pause' : 'resume'}`);
      return;
    }
    fetchQueries();
  }

  async function handleRunNow(q: ScheduledQuery) {
    const res = await fetch(`/api/scheduled-queries/${q.id}/run`, { method: 'POST' });
    if (!res.ok) {
      alert(res.status === 409 ? 'Already running' : 'Could not start run');
      return;
    }
    setTimeout(fetchQueries, 2000);
  }

  async function handleDelete(q: ScheduledQuery) {
    if (!confirm(`Delete "${q.name}"? This will remove all run history.`)) return;
    await fetch(`/api/scheduled-queries/${q.id}`, { method: 'DELETE' });
    fetchQueries();
  }

  function handleEdit(q: ScheduledQuery) {
    setEditing(q);
    setModalOpen(true);
  }

  function closeHistory() {
    setHistoryQuery(null);
    // Drop ?history= so following the same notification again changes the URL and reopens it.
    if (openHistoryFor) router.replace(pathname, { scroll: false });
  }

  function handleCreate() {
    setEditing(null);
    setModalOpen(true);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">
        Loading…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Scheduled Queries</h2>
        <Button onClick={handleCreate} size="sm" className="gap-1.5">
          <Plus className="w-4 h-4" />
          New Query
        </Button>
      </div>

      {queries.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-muted-foreground gap-3">
            <p className="text-sm">No scheduled queries yet.</p>
            <Button onClick={handleCreate} variant="outline" size="sm" className="gap-1.5">
              <Plus className="w-4 h-4" />
              Create your first
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {queries.map((q) => {
            // A job reconcile hasn't given a check yet still shows its own fields.
            const first = q.checks?.[0] ?? q;
            const { nextRunAt, lastRunAt } = runTimes(q);
            return (
              <Card
                key={q.id}
                className={`overflow-hidden ${q.isActive ? '' : 'opacity-60'}`}
              >
                <CardHeader className="pb-2 pt-4 px-4">
                  {/* Stacks below sm: five 32px actions are ~176px of a 279px
                      card row, which truncated the query name to a few
                      characters and put "Run now" four pixels from "Delete". */}
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 sm:gap-3 min-w-0">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <CardTitle className="text-base leading-snug truncate min-w-0" title={q.name}>
                          {q.name}
                        </CardTitle>
                        <Badge
                          variant={q.isActive ? 'default' : 'secondary'}
                          className="text-xs flex-shrink-0"
                        >
                          {q.isActive ? 'Active' : 'Paused'}
                        </Badge>
                        <ConnectionBadge connectionId={q.connectionId} verb="Runs on" />
                      </div>
                      {q.description && (
                        <p
                          className="text-sm text-muted-foreground mt-0.5 line-clamp-3"
                          title={q.description}
                        >
                          {q.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0 max-sm:self-end">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-10 w-10 md:h-8 md:w-8"
                        title="Run now"
                        aria-label="Run now"
                        onClick={() => handleRunNow(q)}
                      >
                        <PlayCircle className="w-4 h-4" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-10 w-10 md:h-8 md:w-8"
                        title={q.isActive ? 'Pause' : 'Resume'}
                        aria-label={q.isActive ? 'Pause' : 'Resume'}
                        onClick={() => handleToggleActive(q)}
                      >
                        {q.isActive ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-10 w-10 md:h-8 md:w-8"
                        title="Run history"
                        aria-label="Run history"
                        onClick={() => setHistoryQuery(q)}
                      >
                        <History className="w-4 h-4" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-10 w-10 md:h-8 md:w-8"
                        title="Edit"
                        aria-label="Edit"
                        onClick={() => handleEdit(q)}
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-10 w-10 md:h-8 md:w-8 text-destructive hover:text-destructive"
                        title="Delete"
                        aria-label="Delete"
                        onClick={() => handleDelete(q)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="px-4 pb-4 space-y-2 min-w-0">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground min-w-0 break-words">
                    {(q.checks?.length ?? 0) > 1 ? (
                      <span className="font-medium text-foreground">{q.checks?.length} checks</span>
                    ) : (
                      <>
                        <span>
                          <span className="font-medium text-foreground">{first.scheduleLabel}</span>
                          {' '}({first.timezone})
                        </span>
                        {first.thresholdEnabled && (
                          <span>
                            Threshold: {first.thresholdMetric}
                            {first.thresholdColumn ? ` (${first.thresholdColumn})` : ''}{' '}
                            {first.thresholdOperator} {first.thresholdValue}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {lastRunAt && (
                      <span>
                        Last run:{' '}
                        {formatDistanceToNow(new Date(lastRunAt), { addSuffix: true })}
                      </span>
                    )}
                    {nextRunAt && q.isActive && (
                      <span>
                        Next run:{' '}
                        {formatDistanceToNow(new Date(nextRunAt), { addSuffix: true })}
                      </span>
                    )}
                  </div>
                  <pre
                    className="text-xs text-muted-foreground bg-muted/50 rounded px-2 py-1.5 truncate font-mono min-w-0"
                    title={first.sqlQuery}
                  >
                    {first.sqlQuery}
                  </pre>
                  {q.reportSqlQuery && (
                    <pre
                      className="text-xs text-muted-foreground bg-muted/50 rounded px-2 py-1.5 truncate font-mono min-w-0"
                      title={q.reportSqlQuery}
                    >
                      Report: {q.reportSqlQuery}
                    </pre>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <ScheduledQueryModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSaved={fetchQueries}
        editing={editing}
      />

      {historyQuery && (
        <RunHistoryDrawer
          key={historyQuery.id}
          queryId={historyQuery.id}
          queryName={historyQuery.name}
          connectionId={historyQuery.connectionId}
          open={!!historyQuery}
          onClose={closeHistory}
        />
      )}
    </div>
  );
}
