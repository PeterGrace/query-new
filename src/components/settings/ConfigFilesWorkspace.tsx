'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { linkRemoteImages } from '@/lib/markdown/message-markdown';
import { ExternalLink, Eye, FlaskConical, Loader2, Lock, Pencil, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EVALS_YAML_DOCS_URL, EVALS_YAML_EXAMPLE } from '@/lib/evals/example';
import { CONFIG_FILE_NAMES } from '@/lib/org-config/config-files';
import { clearConfigDraft, clearConfigDrafts, loadConfigDraft, saveConfigDraft, type ConfigFileDraft, type DraftOwner } from '@/lib/org-config/config-drafts';
import type { OrgConfigFileName } from '@/lib/org-config/diff';
import { markdownOutline, yamlOutline, type OutlineEntry } from '@/lib/org-config/outline';
import { cn } from '@/lib/utils';
import { ConfigCodeEditor, type ConfigCodeEditorHandle } from './ConfigCodeEditor';
import { ConfigFileReview, type ConfirmFlag, type Conflict, type ReviewIssue, type SaveProblem } from './ConfigFileReview';
import { ConfigProposals } from './ConfigProposals';
import { MARKDOWN_COMPONENTS } from './markdown-components';
import { SaveCompanyFirst } from './SaveCompanyFirst';
import { formatDateTime } from '@/lib/format-date';

// Settings → Admin → Config files: the org config's files, each viewed
// (rendered or highlighted, with an outline and search) and edited whole in
// CodeMirror, checked as typed (POST /api/admin/org-config/validate), reviewed
// as a diff and saved as a new version (PUT /api/admin/org-config/files/<file>).
// Unsaved edits are kept as local drafts (src/lib/org-config/config-drafts.ts).

interface Loaded {
  orgId: string;
  /** The signed-in admin's profile id: drafts are theirs alone. */
  userId: string;
  version: number | null;
  packManaged: boolean;
  newerSchema: boolean;
  files: Record<OrgConfigFileName, string>;
  maxChars: Record<OrgConfigFileName, number>;
}

const FILE_HINTS: Record<OrgConfigFileName, string> = {
  'knowledge.md': "Markdown the chat and dashboard agents are told about your organization: facts they can't find on their own. HTML comments are not sent to the agent.",
  'semantic.yaml': 'The cubes, metrics, routing rules, glossary and reference queries the agent answers from.',
  'org.yaml': 'Company, sign-in, branding, LLM, connectors and warehouse settings. Secrets appear as references (secret:NAME), never values.',
  'evals.yaml': 'Eval cases: questions your team asks, and what a correct answer has (facts, figures, tool use, a rubric). The agent is only ever asked the questions, never shown what is expected.',
};

const VALIDATE_DELAY_MS = 400;
const DRAFT_DELAY_MS = 300;

async function fetchFiles(): Promise<Loaded> {
  const res = await fetch('/api/admin/org-config/files');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'Could not load the config files');
  return data;
}

function loadErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Could not load the config files';
}

interface ConfigFilesWorkspaceProps {
  /** The tab to open on, e.g. from ?file=semantic.yaml, or evals.yaml from the Evals page. */
  initialFile?: OrgConfigFileName;
  /** A 1-based line of `initialFile` to show, e.g. from ?line=12 (the Semantic layer page's "View in file"). */
  initialLine?: number;
}

export function ConfigFilesWorkspace({ initialFile, initialLine }: ConfigFilesWorkspaceProps = {}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<OrgConfigFileName>(initialFile ?? 'knowledge.md');
  const [takenOver, setTakenOver] = useState(false);
  const [dirty, setDirty] = useState<Partial<Record<OrgConfigFileName, boolean>>>({});

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setLoaded(await fetchFiles());
    } catch (err) {
      setLoadError(loadErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    let live = true;
    fetchFiles().then(
      (data) => live && setLoaded(data),
      (err) => live && setLoadError(loadErrorMessage(err)),
    );
    return () => {
      live = false;
    };
  }, []);

  const onDirtyChange = useCallback((file: OrgConfigFileName, isDirty: boolean) => {
    setDirty((d) => (Boolean(d[file]) === isDirty ? d : { ...d, [file]: isDirty }));
  }, []);

  if (!loaded) {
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
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  }

  if (loaded.version === null) return <SaveCompanyFirst then="view and edit its files here" />;

  const readOnlyReason = loaded.newerSchema
    ? `Version ${loaded.version} was saved by a newer version of the app, so it is view-only here. Edit it there.`
    : loaded.packManaged && !takenOver
      ? "This config is managed by the deployment's pack, so it is view-only here: each deploy updates it from the pack."
      : null;

  return (
    <div className="space-y-4">
      {loaded.packManaged && !loaded.newerSchema && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm" role="status">
          <p className="flex items-start gap-2">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {takenOver
              ? "Editing is on. Saving any file makes the config admin-owned: later deploys no longer update it from the pack."
              : readOnlyReason}
          </p>
          {!takenOver && (
            <Button variant="outline" size="sm" onClick={() => setTakenOver(true)}>
              Take over from pack
            </Button>
          )}
        </div>
      )}
      {loaded.newerSchema && (
        <p className="rounded-md border p-3 text-sm" role="status">
          {readOnlyReason}
        </p>
      )}
      <ConfigProposals packManaged={loaded.packManaged} readOnlyReason={loaded.newerSchema ? readOnlyReason : null} onAccepted={load} />
      <Tabs value={tab} onValueChange={(v) => setTab(v as OrgConfigFileName)}>
        <TabsList aria-label="Config files">
          {CONFIG_FILE_NAMES.map((file) => (
            <TabsTrigger key={file} value={file} className="font-mono text-xs">
              {file}
              {dirty[file] && (
                <>
                  <span className="ml-1 text-primary-text" aria-hidden>
                    ●
                  </span>
                  <span className="sr-only"> (unsaved changes)</span>
                </>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        {CONFIG_FILE_NAMES.map((file) => (
          // Kept mounted while hidden, so an edit in one tab survives a look at another.
          <TabsContent key={file} value={file} forceMount className="data-[state=inactive]:hidden">
            <ConfigFilePanel
              file={file}
              owner={{ orgId: loaded.orgId, userId: loaded.userId }}
              stored={{ version: loaded.version!, content: loaded.files[file] }}
              maxChars={loaded.maxChars[file]}
              packManaged={loaded.packManaged}
              readOnlyReason={readOnlyReason}
              active={tab === file}
              revealLine={file === initialFile ? initialLine : undefined}
              onDirtyChange={onDirtyChange}
              onSaved={load}
            />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

interface ConfigFilePanelProps {
  file: OrgConfigFileName;
  /** Whose local drafts these are. */
  owner: DraftOwner;
  /** The latest version and this file in it. */
  stored: { version: number; content: string };
  maxChars: number;
  packManaged: boolean;
  /** Why the file can't be edited here; null when it can. */
  readOnlyReason: string | null;
  /** The visible tab: only it answers Cmd/Ctrl+S. */
  active: boolean;
  /** A line to show once, on opening. */
  revealLine?: number;
  onDirtyChange: (file: OrgConfigFileName, dirty: boolean) => void;
  /** Reloads the files after a save (or to show the latest version). */
  onSaved: () => Promise<void>;
}

interface Editing {
  /** The version the edit started from, and the file in it. */
  base: { version: number; content: string };
  text: string;
}

function ConfigFilePanel({ file, owner: ownerProp, stored, maxChars, packManaged, readOnlyReason, active, revealLine, onDirtyChange, onSaved }: ConfigFilePanelProps) {
  const language = file === 'knowledge.md' ? 'markdown' : 'yaml';
  // A stable value, so the draft effect doesn't re-run on every render of the parent.
  const { orgId, userId } = ownerProp;
  const owner = useMemo(() => ({ orgId, userId }), [orgId, userId]);
  const [editing, setEditing] = useState<Editing | null>(null);
  // A line to show is shown in the source.
  const [viewAs, setViewAs] = useState<'rendered' | 'source'>(file === 'knowledge.md' && !revealLine ? 'rendered' : 'source');
  const [draft, setDraft] = useState<ConfigFileDraft | null>(() => {
    const found = loadConfigDraft(owner, file);
    return found && found.content !== stored.content ? found : null;
  });
  const [issues, setIssues] = useState<ReviewIssue[]>([]);
  const [checking, setChecking] = useState<'idle' | 'checking' | 'failed'>('idle');
  const [reviewOpen, setReviewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [searchRequest, setSearchRequest] = useState(0);
  const editorRef = useRef<ConfigCodeEditorHandle>(null);
  const renderedRef = useRef<HTMLDivElement>(null);

  const text = editing?.text ?? stored.content;
  const isDirty = editing !== null && editing.text !== editing.base.content;
  const deferredText = useDeferredValue(text);
  const outline = useMemo(() => (language === 'markdown' ? markdownOutline(deferredText) : yamlOutline(deferredText)), [language, deferredText]);
  const fileIssues = useMemo(() => issues.filter((i) => i.file === file), [issues, file]);
  // Memoized: a new array would re-dispatch the lint on every render.
  const diagnostics = useMemo(() => fileIssues.flatMap((i) => (i.line ? [{ line: i.line, message: i.message }] : [])), [fileIssues]);
  const overLimit = text.length > maxChars;
  const blockingIssues = fileIssues.length + (overLimit && file !== 'knowledge.md' ? 1 : 0);

  useEffect(() => onDirtyChange(file, isDirty), [file, isDirty, onDirtyChange]);

  // Once, on opening: the editor holds the line until CodeMirror has loaded.
  const revealed = useRef(false);
  useEffect(() => {
    if (revealed.current || !revealLine) return;
    revealed.current = true;
    editorRef.current?.goToLine(revealLine);
  }, [revealLine]);

  // Live check: the edit with the stored other two files, as saving checks it.
  useEffect(() => {
    if (!editing) return;
    const controller = new AbortController();
    const content = editing.text;
    const timer = setTimeout(async () => {
      // A YAML file over the request bound can't be sent; the meter says why.
      if (file !== 'knowledge.md' && content.length > maxChars) return;
      setChecking('checking');
      try {
        const res = await fetch('/api/admin/org-config/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file, content }),
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error);
        // A reply for older text, its request already cancelled, is dropped.
        if (controller.signal.aborted) return;
        setIssues(data.issues ?? []);
        setChecking('idle');
      } catch {
        if (!controller.signal.aborted) setChecking('failed');
      }
    }, VALIDATE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [editing, file, maxChars]);

  // Unsaved edits survive a reload: kept per org, file and base version.
  useEffect(() => {
    if (!editing) return;
    const timer = setTimeout(() => {
      if (editing.text === editing.base.content) clearConfigDraft(owner, file, editing.base.version);
      else saveConfigDraft(owner, { file, baseVersion: editing.base.version, baseContent: editing.base.content, content: editing.text, savedAt: Date.now() });
    }, DRAFT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [editing, owner, file]);

  const openReview = useCallback(() => {
    if (!editing || editing.text === editing.base.content) return;
    setProblem(null);
    setReviewOpen(true);
  }, [editing]);

  // Cmd/Ctrl+S anywhere on the page reviews the visible tab's edit (the editor handles its own).
  useEffect(() => {
    if (!active || !editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 's' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      // The editor's own keymap (on .cm-content only, not its search panel) has opened the review already.
      if (event.target instanceof Element && event.target.closest('.cm-content')) return;
      // Never the browser's "Save page"; an open review isn't opened again.
      event.preventDefault();
      if (!reviewOpen) openReview();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, editing, openReview, reviewOpen]);

  const startEditing = (from: Editing) => {
    setEditing(from);
    setIssues([]);
    setChecking('idle');
    setDraft(null);
  };

  const stopEditing = () => {
    setEditing(null);
    setIssues([]);
    setReviewOpen(false);
    setConflict(null);
    setProblem(null);
  };

  const discard = () => {
    clearConfigDrafts(owner, file);
    stopEditing();
  };

  const save = async ({ note, confirm }: { note: string; confirm: ConfirmFlag[] }) => {
    if (!editing) return;
    setSaving(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/admin/org-config/files/${encodeURIComponent(file)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: editing.text,
          expectedVersion: editing.base.version,
          ...(note.trim() && { note: note.trim() }),
          ...Object.fromEntries(confirm.map((flag) => [flag, true])),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        clearConfigDrafts(owner, file);
        stopEditing();
        toast.success(
          data.rebasedFrom
            ? `Saved as org config version ${data.version}, over the other files' changes since version ${data.rebasedFrom}`
            : `Saved as org config version ${data.version}`,
        );
        await onSaved();
        return;
      }
      if (res.status === 409 && data.reason === 'conflict') {
        setConflict({ version: data.version, createdBy: data.createdBy ?? null, theirs: data.theirs });
        return;
      }
      if (data.reason === 'unchanged') {
        clearConfigDrafts(owner, file);
        stopEditing();
        toast.info(`${file} already has these contents; nothing was saved`);
        await onSaved();
        return;
      }
      const serverIssues: ReviewIssue[] = data.issues ?? [];
      // Validation issues are this file's lint too.
      if (serverIssues.some((i) => i.file === file && !data.confirm)) setIssues(serverIssues);
      setProblem({ message: data.error ?? 'Could not save', issues: serverIssues, confirm: data.confirm });
    } catch {
      setProblem({ message: 'Could not save', issues: [] });
    } finally {
      setSaving(false);
    }
  };

  const keepMine = () => {
    if (!editing || !conflict) return;
    // The edit now starts from their version: the review shows, and the save makes, mine over theirs.
    clearConfigDraft(owner, file, editing.base.version);
    setEditing({ base: { version: conflict.version, content: conflict.theirs }, text: editing.text });
    setConflict(null);
    setProblem(null);
  };

  const discardMine = async () => {
    discard();
    await onSaved();
  };

  const goTo = (line: number) => {
    if (!editing && viewAs === 'rendered') {
      const target = renderedRef.current?.querySelector<HTMLElement>(`[data-source-line="${line}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      target?.focus({ preventScroll: true });
      return;
    }
    editorRef.current?.goToLine(line);
  };

  const search = () => {
    // Search is CodeMirror's: rendered markdown switches to its source.
    if (!editing && viewAs === 'rendered') setViewAs('source');
    setSearchRequest((n) => n + 1);
  };

  const showRendered = !editing && viewAs === 'rendered';
  const showEvalsEmpty = file === 'evals.yaml' && !editing && !stored.content.trim();

  return (
    <div className="space-y-3 pt-2">
      <p className="text-xs text-muted-foreground">
        {FILE_HINTS[file]}
        {file === 'semantic.yaml' && (
          <>
            {' '}
            <Link href="/settings/admin/semantic" className="text-primary-text underline underline-offset-2">
              Edit it item by item on the Semantic layer page
            </Link>
          </>
        )}
      </p>

      {draft && !editing && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm" role="status">
          <p>
            You have an unsaved draft of {file} from {formatDateTime(draft.savedAt)}, started on version {draft.baseVersion}.
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={readOnlyReason !== null}
              onClick={() => startEditing({ base: { version: draft.baseVersion, content: draft.baseContent }, text: draft.content })}
            >
              Restore draft
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                clearConfigDrafts(owner, file);
                setDraft(null);
              }}
            >
              Discard draft
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {editing ? (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium">
              <Pencil className="h-4 w-4" aria-hidden />
              Editing from version {editing.base.version}
            </span>
          ) : (
            <>
              <Button size="sm" disabled={readOnlyReason !== null} onClick={() => startEditing({ base: stored, text: stored.content })} title={readOnlyReason ?? undefined}>
                <Pencil className="h-4 w-4" aria-hidden />
                Edit
              </Button>
              {file === 'knowledge.md' && (
                <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Show as">
                  {(['rendered', 'source'] as const).map((as) => (
                    <button
                      key={as}
                      type="button"
                      aria-pressed={viewAs === as}
                      onClick={() => setViewAs(as)}
                      className={cn('rounded px-2 py-1 text-xs capitalize focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', viewAs === as ? 'bg-muted font-medium' : 'text-muted-foreground hover:text-foreground')}
                    >
                      {as}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          <Button size="sm" variant="ghost" onClick={search} aria-label={`Search ${file}`} title="Search (Cmd/Ctrl+F in the editor)">
            <Search className="h-4 w-4" aria-hidden />
            Search
          </Button>
        </div>
        {editing && (
          <div className="flex flex-wrap items-center gap-2">
            <CheckStatus checking={checking} issues={fileIssues.length} />
            <Button size="sm" variant="outline" onClick={discard} disabled={saving}>
              {isDirty ? 'Discard changes' : 'Done'}
            </Button>
            <Button size="sm" onClick={openReview} disabled={!isDirty} title="Cmd/Ctrl+S">
              <Eye className="h-4 w-4" aria-hidden />
              Review changes
            </Button>
          </div>
        )}
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
        <Outline entries={outline} onSelect={goTo} />
        <div className="min-w-0 space-y-3">
          <div className={cn('h-[60vh] min-h-72 overflow-hidden rounded-md border', editing && 'ring-1 ring-primary/30')}>
            {showEvalsEmpty ? (
              <EvalsEmptyState onStart={readOnlyReason === null ? () => startEditing({ base: stored, text: EVALS_YAML_EXAMPLE }) : undefined} />
            ) : showRendered ? (
              <div ref={renderedRef} className="h-full overflow-y-auto px-4 py-3" aria-label={`${file}, rendered`} role="document" tabIndex={0}>
                {stored.content.trim() ? <RenderedMarkdown text={stored.content} /> : <p className="text-sm text-muted-foreground">{file} is empty.</p>}
              </div>
            ) : (
              <ConfigCodeEditor
                ref={editorRef}
                className="h-full"
                value={text}
                language={language}
                readOnly={!editing}
                ariaLabel={editing ? `Edit ${file}` : file}
                diagnostics={editing ? diagnostics : undefined}
                onChange={(value) => setEditing((e) => (e ? { ...e, text: value } : e))}
                onSave={openReview}
                searchRequest={searchRequest}
              />
            )}
          </div>
          {editing && <SizeMeter length={text.length} max={maxChars} prominent={file === 'knowledge.md'} />}
          {editing && issues.length > 0 && <IssueList file={file} issues={issues} onGoTo={goTo} />}
        </div>
      </div>

      {editing && (
        <ConfigFileReview
          open={reviewOpen}
          file={file}
          base={editing.base}
          text={editing.text}
          blockingIssues={blockingIssues}
          packManaged={packManaged}
          saving={saving}
          problem={problem}
          conflict={conflict}
          onSave={(options) => void save(options)}
          onKeepMine={keepMine}
          onDiscardMine={() => void discardMine()}
          onClose={() => {
            setReviewOpen(false);
            setConflict(null);
            setProblem(null);
          }}
        />
      )}
    </div>
  );
}

function EvalsEmptyState({ onStart }: { onStart?: () => void }) {
  return (
    <div className="h-full space-y-3 overflow-y-auto px-4 py-3 text-sm" role="region" aria-label="evals.yaml is empty">
      <p className="flex items-center gap-2 font-medium">
        <FlaskConical className="h-4 w-4" aria-hidden />
        No eval cases yet
      </p>
      <p className="text-muted-foreground">
        Each case is a question with the checks a correct answer must pass. Once saved, run them and see their results in Settings → Admin → Evals.
      </p>
      <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">{EVALS_YAML_EXAMPLE}</pre>
      <div className="flex flex-wrap items-center gap-3">
        {onStart && (
          <Button size="sm" onClick={onStart}>
            Start from this example
          </Button>
        )}
        <a href={EVALS_YAML_DOCS_URL} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-primary-text underline underline-offset-2">
          The evals.yaml format
          <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      </div>
    </div>
  );
}

function CheckStatus({ checking, issues }: { checking: 'idle' | 'checking' | 'failed'; issues: number }) {
  return (
    <span className="text-xs text-muted-foreground" aria-live="polite">
      {checking === 'checking' ? (
        <span className="inline-flex items-center gap-1">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          Checking…
        </span>
      ) : checking === 'failed' ? (
        <span className="text-amber-600 dark:text-amber-400">Couldn&apos;t check; saving still does</span>
      ) : issues > 0 ? (
        <span className="text-destructive">{issues === 1 ? '1 issue' : `${issues} issues`}</span>
      ) : (
        'No issues'
      )}
    </span>
  );
}

function SizeMeter({ length, max, prominent }: { length: number; max: number; prominent: boolean }) {
  const ratio = Math.min(1, length / max);
  const over = length > max;
  // The YAML files' bound is far off for any real file: shown only near it.
  if (!prominent && ratio < 0.8) return null;
  return (
    <div className="space-y-1">
      <div
        role="meter"
        aria-label="Size"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={length}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className={cn('h-full rounded-full', over ? 'bg-destructive' : ratio > 0.9 ? 'bg-amber-500' : 'bg-primary')} style={{ width: `${ratio * 100}%` }} />
      </div>
      <p className={cn('text-xs', over ? 'text-destructive' : 'text-muted-foreground')}>
        {length.toLocaleString('en-US')} / {max.toLocaleString('en-US')} characters
      </p>
    </div>
  );
}

function IssueList({ file, issues, onGoTo }: { file: OrgConfigFileName; issues: ReviewIssue[]; onGoTo: (line: number) => void }) {
  return (
    <div className="rounded-md border border-destructive/40 p-3" role="region" aria-label="Issues">
      <ul className="space-y-1 text-sm">
        {issues.map((issue, i) => {
          const here = issue.file === file;
          return (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2">
              {here && issue.line ? (
                <button type="button" onClick={() => onGoTo(issue.line!)} className="font-mono text-xs text-destructive underline underline-offset-2 hover:no-underline">
                  Line {issue.line}
                </button>
              ) : (
                <span className="font-mono text-xs text-muted-foreground">{here ? file : `${issue.file} (stored)`}</span>
              )}
              {issue.path && <span className="font-mono text-xs text-muted-foreground">{issue.path}</span>}
              <span>{issue.message}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Outline({ entries, onSelect }: { entries: OutlineEntry[]; onSelect: (line: number) => void }) {
  // Indented from the shallowest entry: a file of ### headings isn't all indented.
  const top = Math.min(...entries.map((e) => e.depth));
  return (
    <nav aria-label="Outline" className="max-h-40 overflow-y-auto rounded-md border p-2 lg:max-h-[60vh]">
      <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">Outline</p>
      {entries.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">Nothing to outline.</p>
      ) : (
        <ul className="space-y-0.5">
          {entries.map((entry) => (
            <li key={`${entry.line}:${entry.label}`}>
              <button
                type="button"
                onClick={() => onSelect(entry.line)}
                className="w-full truncate rounded px-1 py-0.5 text-left text-xs hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                style={{ paddingLeft: `${0.25 + (entry.depth - top) * 0.75}rem` }}
                title={`${entry.label} (line ${entry.line})`}
              >
                {entry.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}

function RenderedMarkdown({ text }: { text: string }) {
  return (
    // skipHtml: raw HTML (the file's <!-- comments --> above all) isn't shown, as the agent isn't sent it.
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[linkRemoteImages]} components={MARKDOWN_COMPONENTS} skipHtml>
      {text}
    </ReactMarkdown>
  );
}
