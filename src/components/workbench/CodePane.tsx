'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, FileCode2, FileJson, FileText, Folder, Lock, Save, Palette } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { highlightCode, languageForPath } from '@/lib/code-highlight';
import { DEFAULT_APP_FILES, TEMPLATE_FILES } from '@/lib/webcontainer/template.generated';
import { SaveConflictError, type WorkflowApp } from '@/hooks/useWorkflowApp';

/**
 * An unsaved edit. `base` is the stored contents it started from (null: not
 * stored yet, e.g. a template default) — the save sends it so the server can
 * refuse to overwrite a newer builder write.
 */
interface Draft {
  text: string;
  base: string | null;
}

interface Entry {
  path: string;
  locked: boolean;
}

function iconFor(path: string) {
  if (path.endsWith('.json')) return FileJson;
  if (path.endsWith('.css')) return Palette;
  if (/\.(tsx?|jsx?)$/.test(path)) return FileCode2;
  return FileText;
}

/**
 * File tree + editor. App files are editable (⌘S saves to the server, which
 * hot-syncs the container); template files are shown read-only so users (and
 * curious builders) can see the kit's API.
 */
export function CodePane({ app, editable }: { app: WorkflowApp; editable: boolean }) {
  const appFiles = useMemo(() => ({ ...DEFAULT_APP_FILES, ...app.files }), [app.files]);
  const entries: Entry[] = useMemo(() => {
    const own = Object.keys(appFiles).map((p) => ({ path: p, locked: false }));
    const kit = Object.keys(TEMPLATE_FILES).map((p) => ({ path: p, locked: true }));
    return [...own, ...kit].sort((a, b) => a.path.localeCompare(b.path));
  }, [appFiles]);

  const [selected, setSelected] = useState<string>('src/App.tsx');
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(['src/qn']));
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const locked = selected in TEMPLATE_FILES;
  const original = locked ? TEMPLATE_FILES[selected] : appFiles[selected] ?? '';
  const value = drafts[selected]?.text ?? original;
  const dirty = Object.keys(drafts).filter((p) => drafts[p].text !== (appFiles[p] ?? ''));
  // Dirty drafts whose file changed on the server (a builder write) after the edit began.
  const stale = dirty.filter((p) => (app.files[p] ?? null) !== drafts[p].base);
  const selectedStale = stale.includes(selected);

  const edit = (path: string, text: string) =>
    setDrafts((d) => ({ ...d, [path]: { text, base: d[path] ? d[path].base : (app.files[path] ?? null) } }));

  // Drop drafts the server has caught up with (e.g. the builder wrote the same thing).
  useEffect(() => {
    setDrafts((d) => {
      const next = { ...d };
      for (const p of Object.keys(next)) if (next[p].text === appFiles[p]) delete next[p];
      return next;
    });
  }, [appFiles]);

  // Unsaved edits would be lost on reload or navigation.
  const hasDirty = dirty.length > 0;
  useEffect(() => {
    if (!hasDirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasDirty]);

  /** Keep my edit of `path`, replacing the newer server version on save. */
  const overwrite = (path: string) =>
    setDrafts((d) => (d[path] ? { ...d, [path]: { ...d[path], base: app.files[path] ?? null } } : d));

  const discard = (path: string) =>
    setDrafts((d) => {
      const next = { ...d };
      delete next[path];
      return next;
    });

  const save = async () => {
    if (!dirty.length || saving) return;
    if (stale.length) {
      toast.error(`${stale.length === 1 ? stale[0] : `${stale.length} files`} changed since you started editing — overwrite or discard first`);
      if (!selectedStale) setSelected(stale[0]);
      return;
    }
    setSaving(true);
    const sent = Object.fromEntries(dirty.map((p) => [p, drafts[p].text]));
    try {
      await app.saveFiles(dirty.map((p) => ({ path: p, contents: drafts[p].text, base: drafts[p].base })));
      // Keep anything typed while the save was in flight, now based on what was saved.
      setDrafts((d) => {
        const next: Record<string, Draft> = {};
        for (const [p, draft] of Object.entries(d)) {
          if (!(p in sent)) next[p] = draft;
          else if (draft.text !== sent[p]) next[p] = { text: draft.text, base: sent[p] };
        }
        return next;
      });
      toast.success(`Saved ${dirty.length} ${dirty.length === 1 ? 'file' : 'files'}`);
    } catch (err) {
      if (err instanceof SaveConflictError) {
        toast.error(`${err.message} — overwrite or discard first`);
        if (err.paths[0] && !err.paths.includes(selected)) setSelected(err.paths[0]);
      } else {
        toast.error(err instanceof Error ? err.message : 'Save failed');
      }
    } finally {
      setSaving(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault();
      void save();
      return;
    }
    if (e.key === 'Tab' && !locked) {
      e.preventDefault();
      const el = e.currentTarget;
      const { selectionStart: s, selectionEnd: end } = el;
      const next = value.slice(0, s) + '  ' + value.slice(end);
      edit(selected, next);
      requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
    }
  };

  // Group into folders one level deep for a compact tree.
  const tree = useMemo(() => {
    const groups = new Map<string, Entry[]>();
    for (const e of entries) {
      const dir = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '';
      groups.set(dir, [...(groups.get(dir) ?? []), e]);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [entries]);

  const lineCount = value.split('\n').length;
  const highlighted = useMemo(() => highlightCode(value, languageForPath(selected)), [value, selected]);

  return (
    <div className="flex h-full min-h-0">
      <aside className="w-56 shrink-0 overflow-y-auto border-r bg-muted/20 py-2 text-[13px]">
        {tree.map(([dir, files]) => {
          const isCollapsed = collapsed.has(dir);
          return (
            <div key={dir || '/'}>
              {dir && (
                <button
                  onClick={() =>
                    setCollapsed((c) => {
                      const n = new Set(c);
                      if (n.has(dir)) n.delete(dir);
                      else n.add(dir);
                      return n;
                    })
                  }
                  className="flex w-full items-center gap-1 px-2 py-1 text-muted-foreground hover:text-foreground"
                >
                  {isCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                  <Folder className="size-3.5" />
                  <span className="truncate">{dir}</span>
                  {dir === 'src/qn' && <span className="ml-auto rounded bg-muted px-1 text-[10px]">kit</span>}
                </button>
              )}
              {!isCollapsed &&
                files.map((f) => {
                  const Icon = iconFor(f.path);
                  const name = f.path.split('/').pop();
                  return (
                    <button
                      key={f.path}
                      onClick={() => setSelected(f.path)}
                      className={cn(
                        'flex w-full items-center gap-1.5 py-1 pr-2 text-left hover:bg-muted',
                        dir ? 'pl-7' : 'pl-3',
                        selected === f.path && 'bg-accent text-accent-foreground',
                        f.locked ? 'text-muted-foreground' : 'text-foreground',
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" />
                      <span className="truncate">{name}</span>
                      {dirty.includes(f.path) && <span className="ml-auto size-1.5 rounded-full bg-foreground" title="Unsaved" />}
                      {f.locked && <Lock className="ml-auto size-3 opacity-40" />}
                    </button>
                  );
                })}
            </div>
          );
        })}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-1.5 text-xs">
          <span className="truncate font-mono text-muted-foreground">{selected}</span>
          {locked && (
            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              <Lock className="size-2.5" /> template · read-only
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            {dirty.length > 0 && <span className="text-muted-foreground">{dirty.length} unsaved</span>}
            {editable && (
              <button
                onClick={save}
                disabled={!dirty.length || saving}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-1 font-medium hover:bg-muted disabled:opacity-40"
              >
                <Save className="size-3" /> {saving ? 'Saving…' : 'Save'} <kbd className="ml-1 text-[10px] text-muted-foreground">⌘S</kbd>
              </button>
            )}
          </div>
        </div>
        {selectedStale && (
          <div className="flex items-center gap-2 border-b bg-amber-500/10 px-3 py-1.5 text-xs">
            <AlertTriangle className="size-3.5 shrink-0 text-amber-600" />
            <span className="min-w-0 flex-1">The builder changed this file after you started editing.</span>
            <button onClick={() => discard(selected)} className="rounded-md border px-2 py-0.5 font-medium hover:bg-muted">
              Discard my edits
            </button>
            <button onClick={() => overwrite(selected)} className="rounded-md border px-2 py-0.5 font-medium hover:bg-muted">
              Keep my edits
            </button>
          </div>
        )}
        <div className="relative flex min-h-0 flex-1 overflow-auto bg-background font-mono text-[12.5px] leading-[1.6]">
          <div aria-hidden className="sticky left-0 select-none border-r bg-muted/20 px-2 py-3 text-right text-muted-foreground/50">
            {Array.from({ length: lineCount }, (_, i) => (
              <div key={i}>{i + 1}</div>
            ))}
          </div>
          {/* Highlighted layer + transparent textarea on top: stays a plain,
              editable textarea (⌘S, Tab) while showing syntax colors. Both
              share font, padding and no-wrap so glyphs line up exactly. */}
          <div className="relative min-w-max flex-1">
            <pre
              aria-hidden
              className="qn-code pointer-events-none m-0 whitespace-pre px-3 py-3 font-mono [tab-size:2]"
              dangerouslySetInnerHTML={{ __html: highlighted + '\n' }}
            />
            <textarea
              ref={textareaRef}
              value={value}
              readOnly={locked || !editable}
              onChange={(e) => edit(selected, e.target.value)}
              onKeyDown={onKeyDown}
              spellCheck={false}
              wrap="off"
              className="absolute inset-0 h-full w-full resize-none overflow-hidden whitespace-pre bg-transparent px-3 py-3 font-mono text-transparent caret-foreground outline-none [font-size:inherit] [line-height:inherit] [letter-spacing:inherit] [tab-size:2] selection:bg-primary/20"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
