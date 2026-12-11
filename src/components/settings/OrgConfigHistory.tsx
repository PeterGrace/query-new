'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { History, Loader2, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import type { OrgConfigFileDiff } from '@/lib/org-config/diff';
import { CONFIRM_LABELS, type ConfirmFlag } from './ConfigFileReview';
import { ConsumerDomainConfirm } from './ConsumerDomainConfirm';
import { FileDiff } from './FileDiff';
import { formatIssue, type Issue } from './org-config-issues';
import { formatDateTime as formatDate } from '@/lib/format-date';

// Settings → Admin → Config history, over /api/admin/org-config/versions:
// every saved org config version, what each changed, and restoring one (saved
// again as a new version; nothing is deleted).

interface VersionSummary {
  version: number;
  createdAt: string;
  createdBy: string | null;
  note: string | null;
  schemaVersion: number;
}

interface VersionList {
  versions: VersionSummary[];
  /** This build's schema version. */
  schemaVersion: number;
  packOwned: boolean;
}

type RestoreStatus =
  | {
      ok: true;
      changesSignIn: boolean;
      /** Consumer email domains (gmail.com, ...) the restore would newly allow: it needs the admin's confirmation. */
      consumerDomains: string[];
    }
  | { ok: false; reason: string; message: string; issues: Issue[] };

interface VersionDetail {
  version: VersionSummary;
  against: VersionSummary | null;
  latestVersion: number;
  files: OrgConfigFileDiff[];
  restore: RestoreStatus;
}

type Against = 'previous' | 'current';

interface RestoreError {
  message: string;
  issues: string[];
  stale: boolean;
  /** A refusal the admin may confirm past (org.yaml's sign-in and LLM key checks, as on file save). */
  confirm?: ConfirmFlag;
}

export function OrgConfigHistory() {
  const [list, setList] = useState<VersionList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [against, setAgainst] = useState<Against>('previous');
  const [detail, setDetail] = useState<VersionDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  // The admin's confirmation that the restored sign-in may allow a consumer domain: the API refuses one without it.
  const [allowConsumer, setAllowConsumer] = useState(false);
  const [restoreError, setRestoreError] = useState<RestoreError | null>(null);
  // Every refusal confirmed in this restore: each attempt sends all of them, so
  // a second refusal can't bring the first back.
  const [confirmed, setConfirmed] = useState<ConfirmFlag[]>([]);
  // The refusal the checkbox is ticked for: a new one starts unticked.
  const [tickedFor, setTickedFor] = useState<ConfirmFlag | null>(null);
  // Only the newest detail request may land, so a slow one can't replace a later choice.
  const detailRequest = useRef(0);

  const showVersion = useCallback(async (version: number, compare: Against) => {
    const request = ++detailRequest.current;
    setSelected(version);
    setAgainst(compare);
    setDetail(null);
    setDetailError(null);
    setConfirming(false);
    setAllowConsumer(false);
    setRestoreError(null);
    setConfirmed([]);
    setTickedFor(null);
    try {
      const res = await fetch(`/api/admin/org-config/versions/${version}?against=${compare}`);
      const data = await res.json();
      if (request !== detailRequest.current) return;
      if (!res.ok) throw new Error(data.error ?? 'Could not load this version');
      setDetail(data);
    } catch (err) {
      if (request === detailRequest.current) setDetailError(err instanceof Error ? err.message : 'Could not load this version');
    }
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch('/api/admin/org-config/versions');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not load the config history');
      setList(data);
      const newest = (data as VersionList).versions[0];
      if (newest) void showVersion(newest.version, 'previous');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load the config history');
    }
  }, [showVersion]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRestore = async () => {
    if (!detail) return;
    // A refusal that lands after the admin picked another version must not show there: its confirmation would apply to a version they never saw it for.
    const request = detailRequest.current;
    const needsConfirm = restoreError?.confirm;
    const flags = needsConfirm && tickedFor === needsConfirm ? [...new Set([...confirmed, needsConfirm])] : confirmed;
    setConfirmed(flags);
    setTickedFor(null);
    setRestoring(true);
    setRestoreError(null);
    try {
      const res = await fetch(`/api/admin/org-config/versions/${detail.version.version}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: detail.latestVersion,
          ...(allowConsumer && { allowConsumerDomain: true }),
          ...Object.fromEntries(flags.map((flag) => [flag, true])),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (request !== detailRequest.current) return;
        setRestoreError({
          message: data.error ?? 'Could not restore',
          issues: (data.issues ?? []).map(formatIssue),
          stale: res.status === 409 && data.reason !== 'newer-schema',
          confirm: data.confirm,
        });
        return;
      }
      toast.success(`Restored v${detail.version.version} as v${data.version}`);
      setConfirming(false);
      await load();
    } catch {
      if (request === detailRequest.current) setRestoreError({ message: 'Could not restore', issues: [], stale: false });
    } finally {
      setRestoring(false);
    }
  };

  if (loadError) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    );
  }

  if (!list) return <p className="text-sm text-muted-foreground">Loading…</p>;

  if (list.versions.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No org config is saved yet, so there is no history. Every save from now on is kept here.
      </p>
    );
  }

  const latest = list.versions[0].version;

  return (
    <div className="space-y-6">
      <ul className="max-h-72 divide-y overflow-y-auto rounded-md border" aria-label="Versions">
        {list.versions.map((v) => (
          <li key={v.version}>
            <button
              type="button"
              aria-pressed={selected === v.version}
              onClick={() => void showVersion(v.version, against)}
              className={`flex w-full flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-left text-sm hover:bg-muted/50 ${selected === v.version ? 'bg-muted' : ''}`}
            >
              <span className="font-mono font-medium">v{v.version}</span>
              {v.version === latest && <span className="rounded bg-primary/10 px-1.5 text-xs text-primary-text">current</span>}
              <span className="text-muted-foreground">{formatDate(v.createdAt)}</span>
              <span>{v.createdBy ?? 'unknown'}</span>
              {v.note && <span className="text-muted-foreground">· {v.note}</span>}
              {v.schemaVersion !== list.schemaVersion && (
                <span className="text-xs text-amber-600 dark:text-amber-500">schema {v.schemaVersion}</span>
              )}
            </button>
          </li>
        ))}
      </ul>

      {selected !== null && (
        <section className="space-y-4" aria-label={`Version ${selected}`}>
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-sm font-medium">
              <History className="mr-1 inline h-4 w-4" />v{selected}
            </h3>
            <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
              Compared with
              <select
                value={against}
                onChange={(e) => void showVersion(selected, e.target.value as Against)}
                className="h-8 max-w-full rounded-md border bg-background px-2 text-sm"
              >
                <option value="previous">the version before it</option>
                <option value="current">the current version</option>
              </select>
            </label>
          </div>

          {detailError && (
            <p role="alert" className="text-sm text-destructive">
              {detailError}
            </p>
          )}
          {!detail && !detailError && <p className="text-sm text-muted-foreground">Loading…</p>}
          {detail && (
            <>
              <p className="text-xs text-muted-foreground">
                {against === 'previous'
                  ? detail.against
                    ? `What v${detail.version.version} changed from v${detail.against.version}.`
                    : `v${detail.version.version} is the first version: everything in it is new.`
                  : `What restoring v${detail.version.version} would change in the current version (v${detail.latestVersion}).`}
              </p>
              {detail.files.length === 0 ? (
                <p className="text-sm text-muted-foreground">No differences.</p>
              ) : (
                detail.files.map((file) => <FileDiff key={file.file} diff={file} />)
              )}
              <RestorePanel
                detail={detail}
                packOwned={list.packOwned}
                confirming={confirming}
                restoring={restoring}
                allowConsumer={allowConsumer}
                onAllowConsumer={setAllowConsumer}
                error={restoreError}
                ticked={restoreError?.confirm !== undefined && tickedFor === restoreError.confirm}
                onTick={(tick) => setTickedFor(tick ? (restoreError?.confirm ?? null) : null)}
                onConfirm={() => setConfirming(true)}
                onCancel={() => {
                  setConfirming(false);
                  setAllowConsumer(false);
                  setRestoreError(null);
                  setConfirmed([]);
                  setTickedFor(null);
                }}
                onRestore={() => void handleRestore()}
                onReload={() => void load()}
              />
            </>
          )}
        </section>
      )}
    </div>
  );
}

function RestorePanel({
  detail,
  packOwned,
  confirming,
  restoring,
  allowConsumer,
  onAllowConsumer,
  error,
  ticked,
  onTick,
  onConfirm,
  onCancel,
  onRestore,
  onReload,
}: {
  detail: VersionDetail;
  packOwned: boolean;
  confirming: boolean;
  restoring: boolean;
  allowConsumer: boolean;
  onAllowConsumer: (allow: boolean) => void;
  error: RestoreError | null;
  /** Whether the admin ticked the confirmation `error` asks for. */
  ticked: boolean;
  onTick: (ticked: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
  onRestore: () => void;
  onReload: () => void;
}) {
  const { restore } = detail;
  const v = detail.version.version;

  if (!restore.ok) {
    // The current version needs no explanation; anything else says why it can't be restored.
    if (restore.reason === 'current') return null;
    return (
      <div className="space-y-1 rounded-md border p-3 text-sm">
        <p>{restore.message}</p>
        {restore.issues.length > 0 && (
          <ul className="list-disc pl-5 text-xs text-muted-foreground">
            {restore.issues.map((issue, i) => (
              <li key={i}>{formatIssue(issue)}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {restore.changesSignIn && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          Restoring v{v} changes sign-in: who may sign in, or how. It applies to the next sign-in. A restore that would
          lock you out asks you to confirm it first.
        </p>
      )}
      {confirming ? (
        <div className="space-y-3 rounded-md border p-3 text-sm">
          <p>
            Save v{v}&apos;s files as a new version, v{detail.latestVersion + 1}? Nothing is deleted: you can restore
            v{detail.latestVersion} the same way.
            {packOwned && ' The current config comes from the deployment\'s pack; after this it is admin-owned, and the pack will no longer re-sync.'}
          </p>
          <ConsumerDomainConfirm domains={restore.consumerDomains} checked={allowConsumer} onCheckedChange={onAllowConsumer} />
          {error && <RestoreErrorNotice error={error} onReload={onReload} />}
          {error?.confirm && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={ticked} onChange={(e) => onTick(e.target.checked)} />
              {CONFIRM_LABELS[error.confirm]}
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={onRestore}
              disabled={restoring || (restore.consumerDomains.length > 0 && !allowConsumer) || (error?.confirm !== undefined && !ticked)}
            >
              {restoring ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              Restore v{v}
            </Button>
            <Button type="button" variant="outline" onClick={onCancel} disabled={restoring}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="outline" onClick={onConfirm}>
          <RotateCcw className="h-4 w-4" />
          Restore this version
        </Button>
      )}
    </div>
  );
}

function RestoreErrorNotice({ error, onReload }: { error: RestoreError; onReload: () => void }) {
  return (
    <div role="alert" className="space-y-1 text-sm text-destructive">
      <p>{error.message}</p>
      {error.issues.length > 0 && (
        <ul className="list-disc pl-5 text-xs">
          {error.issues.map((issue, i) => (
            <li key={i}>{issue}</li>
          ))}
        </ul>
      )}
      {error.stale && (
        <Button type="button" variant="outline" size="sm" onClick={onReload}>
          Reload
        </Button>
      )}
    </div>
  );
}
