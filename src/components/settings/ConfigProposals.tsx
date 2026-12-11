'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Bot, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { OrgConfigFileName } from '@/lib/org-config/diff';
import { fileDiff, type ReviewIssue } from './ConfigFileReview';
import { FileDiff } from './FileDiff';
import { formatDateTime } from '@/lib/format-date';

// Settings → Admin → Config files: edits to knowledge.md and semantic.yaml the
// chat agent proposed (src/lib/org-config/proposals.ts), each reviewed as a
// diff against the version it was made on and accepted (saved as a new
// version, conflict-checked like any edit here) or rejected.
// ?proposal=<id> opens one: the link the agent and the notification give.

export interface ProposalListItem {
  id: string;
  file: Extract<OrgConfigFileName, 'knowledge.md' | 'semantic.yaml'>;
  baseVersion: number;
  summary: string;
  rationale: string;
  status: 'pending' | 'accepted' | 'rejected' | 'superseded';
  createdByEmail: string | null;
  sessionId: string | null;
  messageId: string | null;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
}

interface ProposalDetail {
  proposal: ProposalListItem & { proposedContent: string };
  base: string | null;
  latest: { version: number; content: string; createdBy: string | null } | null;
}

interface ProposalConflict {
  version: number;
  createdBy: string | null;
  theirs: string;
}

function chatPath(p: Pick<ProposalListItem, 'sessionId' | 'messageId'>): string | null {
  if (!p.sessionId) return null;
  return `/chat/${p.sessionId}${p.messageId ? `#message-${p.messageId}` : ''}`;
}

function who(p: ProposalListItem): string {
  return p.createdByEmail ?? 'A former member';
}

/** Beside "View chat": an admin who isn't in that chat can't open it. */
function ChatAccessNote() {
  return <span className="text-muted-foreground"> (opens only if you have access to that chat)</span>;
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return res.json().catch(() => ({}));
}

async function fetchProposals(): Promise<ProposalListItem[]> {
  const res = await fetch('/api/admin/org-config/proposals');
  const data = await readJson(res);
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not load the proposals');
  return data.proposals as ProposalListItem[];
}

function loadErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Could not load the proposals';
}

/** The proposal id the page was opened for (?proposal=<id>), if any. */
function linkedProposal(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('proposal');
}

export function ConfigProposals({ packManaged, readOnlyReason, onAccepted }: {
  packManaged: boolean;
  /** Why config edits can't be made here (a newer build's version); accepting is one. */
  readOnlyReason: string | null;
  /** Reloads the files after an accept saved a version. */
  onAccepted: () => Promise<void>;
}) {
  const [proposals, setProposals] = useState<ProposalListItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(() => linkedProposal());

  /** `live`: false once the reply is no longer wanted (the component unmounted). */
  const apply = useCallback((reply: Promise<ProposalListItem[]>, live: () => boolean = () => true) => {
    return reply.then(
      (list) => {
        if (!live()) return;
        setProposals(list);
        setLoadError(null);
      },
      (err) => live() && setLoadError(loadErrorMessage(err)),
    );
  }, []);

  const load = useCallback(() => apply(fetchProposals()), [apply]);

  useEffect(() => {
    let live = true;
    // The fetch first, then apply: state is only set in its callbacks.
    void apply(fetchProposals(), () => live);
    return () => {
      live = false;
    };
  }, [apply]);

  const close = () => {
    setOpenId(null);
    // The deep link is spent: a reload shouldn't reopen a decided proposal.
    if (linkedProposal()) {
      const url = new URL(window.location.href);
      url.searchParams.delete('proposal');
      window.history.replaceState(window.history.state, '', url);
    }
  };

  const decided = async (saved: boolean) => {
    close();
    await load();
    if (saved) await onAccepted();
  };

  const pending = proposals?.length ?? 0;

  return (
    <section aria-labelledby="config-proposals-heading" className="space-y-2 rounded-md border p-3">
      <div className="flex items-center gap-2">
        <Bot className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 id="config-proposals-heading" className="text-sm font-medium">
          Agent proposals
        </h3>
        {pending > 0 && (
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary-text">{pending} pending</span>
        )}
      </div>
      {loadError ? (
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
      ) : proposals === null ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : proposals.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No pending proposals. When an admin agrees in chat, the agent can propose an edit to knowledge.md or semantic.yaml for review here.
        </p>
      ) : (
        <ul className="divide-y" aria-label="Pending proposals">
          {proposals.map((p) => {
            const chat = chatPath(p);
            return (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm">
                    <span className="mr-2 font-mono text-xs text-muted-foreground">{p.file}</span>
                    {p.summary}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {who(p)}, {formatDateTime(p.createdAt)}
                    {chat && (
                      <>
                        {' · '}
                        <Link href={chat} className="underline underline-offset-2 hover:no-underline">
                          View chat
                        </Link>
                        <ChatAccessNote />
                      </>
                    )}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => setOpenId(p.id)} aria-label={`Review: ${p.summary}`}>
                  Review
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Dialog open={openId !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent className="sm:max-w-3xl">
          {openId && <ProposalReview key={openId} id={openId} packManaged={packManaged} readOnlyReason={readOnlyReason} onDecided={decided} onClose={close} />}
        </DialogContent>
      </Dialog>
    </section>
  );
}

interface Problem {
  message: string;
  issues: ReviewIssue[];
}

function ProposalReview({ id, packManaged, readOnlyReason, onDecided, onClose }: {
  id: string;
  packManaged: boolean;
  readOnlyReason: string | null;
  onDecided: (saved: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<ProposalDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  // Reject is two steps: the first shows the optional reason, the second rejects.
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [conflict, setConflict] = useState<ProposalConflict | null>(null);
  const [showTheirs, setShowTheirs] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/admin/org-config/proposals/${encodeURIComponent(id)}`)
      .then(async (res) => {
        const data = await readJson(res);
        if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not load the proposal');
        if (live) setDetail(data as unknown as ProposalDetail);
      })
      .catch((err) => live && setLoadError(err instanceof Error ? err.message : 'Could not load the proposal'));
    return () => {
      live = false;
    };
  }, [id]);

  if (loadError) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Proposal</DialogTitle>
          <DialogDescription>{loadError}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </>
    );
  }
  if (!detail) {
    return (
      <DialogHeader>
        <DialogTitle>Proposal</DialogTitle>
        <DialogDescription>Loading…</DialogDescription>
      </DialogHeader>
    );
  }

  const { proposal, latest } = detail;
  const file = proposal.file;
  const base = detail.base ?? latest?.content ?? '';
  const diff = fileDiff(file, base, proposal.proposedContent);
  const pending = proposal.status === 'pending';
  // The file changed after the proposal was made: accepting will find the conflict.
  const stale = latest !== null && latest.version !== proposal.baseVersion && detail.base !== null && latest.content !== detail.base;
  const chat = chatPath(proposal);

  const accept = async (expectedVersion?: number) => {
    setBusy('accept');
    setProblem(null);
    try {
      const res = await fetch(`/api/admin/org-config/proposals/${encodeURIComponent(id)}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(expectedVersion ? { expectedVersion } : {}),
      });
      const data = await readJson(res);
      if (res.ok) {
        toast.success(
          data.rebasedFrom
            ? `Accepted: saved as org config version ${data.version}, over the other files' changes since version ${data.rebasedFrom}`
            : `Accepted: saved as org config version ${data.version}`,
        );
        await onDecided(true);
        return;
      }
      if (data.reason === 'conflict') {
        setConflict({ version: data.version as number, createdBy: (data.createdBy as string | null) ?? null, theirs: data.theirs as string });
        return;
      }
      if (data.reason === 'not-pending' || data.reason === 'already-applied') {
        toast.info(String(data.error));
        await onDecided(false);
        return;
      }
      setProblem({ message: typeof data.error === 'string' ? data.error : 'Could not accept', issues: (data.issues as ReviewIssue[]) ?? [] });
    } catch {
      setProblem({ message: 'Could not accept', issues: [] });
    } finally {
      setBusy(null);
    }
  };

  const reject = async (superseded = false) => {
    setBusy('reject');
    setProblem(null);
    try {
      const res = await fetch(`/api/admin/org-config/proposals/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(note.trim() && { note: note.trim() }), ...(superseded && { superseded: true }) }),
      });
      const data = await readJson(res);
      if (res.ok) {
        toast.success(superseded ? 'Marked superseded; nothing was saved' : 'Rejected; nothing was saved');
        await onDecided(false);
        return;
      }
      if (data.reason === 'not-pending') {
        toast.info(String(data.error));
        await onDecided(false);
        return;
      }
      setProblem({ message: typeof data.error === 'string' ? data.error : 'Could not reject', issues: [] });
    } catch {
      setProblem({ message: 'Could not reject', issues: [] });
    } finally {
      setBusy(null);
    }
  };

  if (conflict) {
    const theirChange = fileDiff(file, base, conflict.theirs);
    const overTheirs = fileDiff(file, conflict.theirs, proposal.proposedContent);
    return (
      <>
        <DialogHeader>
          <DialogTitle>{file} changed since this proposal was made</DialogTitle>
          <DialogDescription>
            {conflict.createdBy ?? 'Someone'} saved version {conflict.version}, which changed {file} since version {proposal.baseVersion}, where the
            proposal started. Nothing was saved.
          </DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>
            <span className="text-foreground">Mark superseded</span>: close the proposal without saving it. Ask the agent to propose it again on the
            latest version if it still applies.
          </li>
          <li>
            <span className="text-foreground">Accept over version {conflict.version}</span>: save the proposed {file} as it is, replacing their change.
            Review below what that does.
          </li>
        </ul>
        {overTheirs ? (
          <FileDiff diff={overTheirs} label={`Accepting over version ${conflict.version}`} />
        ) : (
          <p className="text-sm text-muted-foreground">Version {conflict.version} already reads as the proposal.</p>
        )}
        {showTheirs &&
          (theirChange ? (
            <FileDiff diff={theirChange} label={`Their change (version ${proposal.baseVersion} to ${conflict.version})`} />
          ) : (
            <p className="text-sm text-muted-foreground">Their version of {file} is the same as where the proposal started.</p>
          ))}
        {readOnlyReason && <p className="text-sm text-muted-foreground">{readOnlyReason}</p>}
        {problem && <ProblemNotice problem={problem} />}
        <DialogFooter className="sm:justify-between">
          <Button variant="outline" aria-pressed={showTheirs} onClick={() => setShowTheirs(!showTheirs)}>
            {showTheirs ? 'Hide their change' : 'View their change'}
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" onClick={() => void reject(true)} disabled={busy !== null}>
              {busy === 'reject' && <Loader2 className="h-4 w-4 animate-spin" />}
              Mark superseded
            </Button>
            <Button onClick={() => void accept(conflict.version)} disabled={busy !== null || !overTheirs || readOnlyReason !== null}>
              {busy === 'accept' && <Loader2 className="h-4 w-4 animate-spin" />}
              Accept over version {conflict.version}
            </Button>
          </div>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Proposed edit to {file}</DialogTitle>
        <DialogDescription>
          <span className="block font-medium text-foreground">{proposal.summary}</span>
          Proposed by the agent in {who(proposal)}&apos;s chat, {formatDateTime(proposal.createdAt)}, on version {proposal.baseVersion}.{' '}
          {chat && (
            <>
              <Link href={chat} className="underline underline-offset-2 hover:no-underline">
                View chat
              </Link>
              <ChatAccessNote />
            </>
          )}
        </DialogDescription>
      </DialogHeader>
      {proposal.rationale && (
        <figure className="space-y-1" aria-label="Agent's summary of why">
          <figcaption className="text-xs font-medium text-muted-foreground">Agent&apos;s summary of why</figcaption>
          <blockquote className="border-l-2 pl-3 text-sm text-muted-foreground">{proposal.rationale}</blockquote>
        </figure>
      )}
      {!pending && (
        <p className="rounded-md border p-3 text-sm" role="status">
          This proposal was {proposal.status}
          {proposal.decidedBy ? ` by ${proposal.decidedBy}` : ''}
          {proposal.decidedAt ? ` on ${formatDateTime(proposal.decidedAt)}` : ''}.
        </p>
      )}
      {pending && stale && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm" role="status">
          The latest version ({latest!.version}) also changed {file} since this proposal was made. Accepting checks for a conflict and never
          overwrites that change without asking.
        </p>
      )}
      {pending && packManaged && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          This config was installed from the deployment&apos;s pack. Accepting makes it admin-owned, and later deploys no longer update it from the
          pack.
        </p>
      )}
      {diff ? <FileDiff diff={diff} label="Proposed change" /> : <p className="text-sm text-muted-foreground">No changes.</p>}
      {pending && rejecting && (
        <div className="space-y-1.5">
          <Label htmlFor="proposal-reject-note">Reason for rejecting (optional, kept in the audit log)</Label>
          <Input id="proposal-reject-note" value={note} maxLength={1000} autoFocus onChange={(e) => setNote(e.target.value)} disabled={busy !== null} />
        </div>
      )}
      {readOnlyReason && pending && <p className="text-sm text-muted-foreground">{readOnlyReason}</p>}
      {problem && <ProblemNotice problem={problem} />}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy !== null}>
          Close
        </Button>
        {pending && rejecting && (
          <>
            <Button variant="outline" onClick={() => setRejecting(false)} disabled={busy !== null}>
              Back
            </Button>
            <Button variant="destructive" onClick={() => void reject()} disabled={busy !== null}>
              {busy === 'reject' && <Loader2 className="h-4 w-4 animate-spin" />}
              Reject proposal
            </Button>
          </>
        )}
        {pending && !rejecting && (
          <>
            <Button variant="outline" onClick={() => setRejecting(true)} disabled={busy !== null}>
              Reject…
            </Button>
            <Button onClick={() => void accept()} disabled={busy !== null || !diff || readOnlyReason !== null}>
              {busy === 'accept' && <Loader2 className="h-4 w-4 animate-spin" />}
              Accept and save
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}

function ProblemNotice({ problem }: { problem: Problem }) {
  return (
    <div role="alert" className="space-y-1 text-sm text-destructive">
      <p>{problem.message}</p>
      {problem.issues.length > 0 && (
        <ul className="list-disc pl-5 text-xs">
          {problem.issues.map((issue, i) => (
            <li key={i}>{[issue.file, issue.path, issue.message].filter(Boolean).join(': ')}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
