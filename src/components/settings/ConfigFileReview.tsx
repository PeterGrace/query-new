'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CONFIG_FILE_KEYS } from '@/lib/org-config/config-files';
import { diffOrgConfigFiles, type OrgConfigFileName } from '@/lib/org-config/diff';
import { FileDiff } from './FileDiff';

// The review step of Settings → Admin → Config files: the diff of the edit,
// confirmed before it is saved; and, when the file changed since the edit
// started, the choice of what to do with the two changes.

export interface ReviewIssue {
  file?: string;
  path?: string;
  line?: number;
  message: string;
}

export type ConfirmFlag = 'allowSelfLockout' | 'allowConsumerDomain' | 'allowOffHostKey';

export interface SaveProblem {
  message: string;
  issues: ReviewIssue[];
  /** A refusal the admin may confirm past (org.yaml's sign-in and LLM key checks). */
  confirm?: ConfirmFlag;
}

export interface Conflict {
  /** The latest version, which changed the file. */
  version: number;
  createdBy: string | null;
  /** The file in that version. */
  theirs: string;
}

export const CONFIRM_LABELS: Record<ConfirmFlag, string> = {
  allowSelfLockout: 'I understand: save it anyway',
  allowConsumerDomain: 'Allow anyone with an address on these domains to sign in',
  allowOffHostKey: 'Send the API key to this base URL',
};

/** The diff of one file from `before` to `after`; null when they're the same. */
export function fileDiff(file: OrgConfigFileName, before: string, after: string) {
  const key = CONFIG_FILE_KEYS[file];
  return diffOrgConfigFiles({ [key]: before }, { [key]: after })[0] ?? null;
}

function formatIssue(issue: ReviewIssue): string {
  const where = [issue.file && (issue.line ? `${issue.file}:${issue.line}` : issue.file), issue.path].filter(Boolean).join(' ');
  return where ? `${where}: ${issue.message}` : issue.message;
}

interface ConfigFileReviewProps {
  open: boolean;
  file: OrgConfigFileName;
  base: { version: number; content: string };
  text: string;
  /** This file's issues from the live check: saving waits until there are none. */
  blockingIssues: number;
  packManaged: boolean;
  saving: boolean;
  problem: SaveProblem | null;
  conflict: Conflict | null;
  /** `confirm`: every refusal the admin confirmed in this review; the server stops at the first one not confirmed. */
  onSave: (options: { note: string; confirm: ConfirmFlag[] }) => void;
  /** Moves the edit onto the conflicting version, so the review shows (and saves) it over theirs. */
  onKeepMine: () => void;
  onDiscardMine: () => void;
  onClose: () => void;
}

export function ConfigFileReview(props: ConfigFileReviewProps) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && !props.saving && props.onClose()}>
      <DialogContent className="sm:max-w-3xl">
        {/* Remounted per conflict, so its choices start over. */}
        {props.conflict ? <ConflictBody key={props.conflict.version} {...props} conflict={props.conflict} /> : <ReviewBody {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function ProblemNotice({ problem }: { problem: SaveProblem }) {
  return (
    <div role="alert" className="space-y-1 text-sm text-destructive">
      <p>{problem.message}</p>
      {problem.issues.length > 0 && (
        <ul className="list-disc pl-5 text-xs">
          {problem.issues.map((issue, i) => (
            <li key={i}>{formatIssue(issue)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReviewBody({ file, base, text, blockingIssues, packManaged, saving, problem, onSave, onClose }: ConfigFileReviewProps) {
  const [note, setNote] = useState('');
  // Every flag confirmed in this review: each save sends all of them, so a
  // second refusal can't bring the first back.
  const [confirmed, setConfirmed] = useState<ConfirmFlag[]>([]);
  // The refusal the checkbox is ticked for: a new one starts unticked.
  const [tickedFor, setTickedFor] = useState<ConfirmFlag | null>(null);
  const diff = fileDiff(file, base.content, text);
  const needsConfirm = problem?.confirm;
  const ticked = needsConfirm !== undefined && tickedFor === needsConfirm;

  const save = () => {
    const flags = ticked ? [...new Set([...confirmed, needsConfirm])] : confirmed;
    setConfirmed(flags);
    setTickedFor(null);
    onSave({ note, confirm: flags });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Review changes to {file}</DialogTitle>
        <DialogDescription>
          Saving stores a new org config version with this {file}; the other files stay as they are. Earlier versions stay in
          Config history.
        </DialogDescription>
      </DialogHeader>
      {packManaged && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          This config was installed from the deployment&apos;s pack. After this save it is admin-owned, and later deploys no longer
          update it from the pack.
        </p>
      )}
      {diff ? <FileDiff diff={diff} label="Your changes" /> : <p className="text-sm text-muted-foreground">No changes.</p>}
      {blockingIssues > 0 && (
        <p className="text-sm text-destructive">
          Fix {blockingIssues === 1 ? 'the issue' : `the ${blockingIssues} issues`} in {file} before saving.
        </p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="config-file-note">Note (optional)</Label>
        <Input
          id="config-file-note"
          value={note}
          maxLength={1000}
          placeholder={`Edited ${file} in Settings`}
          onChange={(e) => setNote(e.target.value)}
          disabled={saving}
        />
      </div>
      {problem && <ProblemNotice problem={problem} />}
      {needsConfirm && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={ticked} onChange={(e) => setTickedFor(e.target.checked ? needsConfirm : null)} />
          {CONFIRM_LABELS[needsConfirm]}
        </label>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={saving}>
          Keep editing
        </Button>
        <Button
          onClick={save}
          disabled={saving || !diff || blockingIssues > 0 || (needsConfirm !== undefined && !ticked)}
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Save new version
        </Button>
      </DialogFooter>
    </>
  );
}

function ConflictBody({ file, base, saving, conflict, onKeepMine, onDiscardMine, onClose }: ConfigFileReviewProps & { conflict: Conflict }) {
  const [showTheirs, setShowTheirs] = useState(false);
  const theirChange = fileDiff(file, base.content, conflict.theirs);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{file} changed while you were editing</DialogTitle>
        <DialogDescription>
          {conflict.createdBy ?? 'Someone'} saved version {conflict.version}, which changed {file} since version {base.version}, where your
          edit started. Your edit is not saved yet, and its draft is kept until you choose.
        </DialogDescription>
      </DialogHeader>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>
          <span className="text-foreground">Keep mine</span>: review what your version does to theirs, then save it over version {conflict.version}.
        </li>
        <li>
          <span className="text-foreground">Discard mine</span>: drop your edit and its draft, and show version {conflict.version}.
        </li>
      </ul>
      {showTheirs &&
        (theirChange ? (
          <FileDiff diff={theirChange} label={`Their change (version ${base.version} to ${conflict.version})`} />
        ) : (
          <p className="text-sm text-muted-foreground">Their version of {file} is the same as where you started.</p>
        ))}
      <DialogFooter className="sm:justify-between">
        <Button variant="outline" aria-pressed={showTheirs} onClick={() => setShowTheirs(!showTheirs)}>
          {showTheirs ? 'Hide their change' : 'View their change'}
        </Button>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Keep editing
          </Button>
          <Button variant="outline" onClick={onDiscardMine} disabled={saving}>
            Discard mine
          </Button>
          <Button onClick={onKeepMine} disabled={saving}>
            Keep mine
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
