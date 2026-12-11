'use client';

import { useCallback, useEffect, useState } from 'react';
import { EditorContent, ReactNodeViewRenderer, useEditor } from '@tiptap/react';
import { History, RotateCcw, Save, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Callout, DataBlock, PaperImage, paperExtensions } from '@/lib/paper/extensions';
import { formatDate } from '@/lib/format-date';
import { cn } from '@/lib/utils';
import { DataBlockView } from './DataBlockView';
import { ImageView } from './ImageView';
import { CalloutView } from './CalloutView';
import { PaperContext } from './PaperContext';

interface Version {
  id: string;
  version_number: number;
  author_kind: 'baseline' | 'user' | 'agent' | 'auto' | 'restore';
  author_email: string | null;
  label: string | null;
  created_at: string;
  words: number;
}

function describe(v: Version): string {
  if (v.label) return v.label;
  switch (v.author_kind) {
    case 'baseline': return 'Created';
    case 'auto': return 'Autosaved';
    case 'agent': return 'After query’s edits';
    case 'restore': return 'Restored';
    default: return 'Saved';
  }
}

function Preview({ content }: { content: Record<string, unknown> }) {
  const editor = useEditor({
    editable: false,
    immediatelyRender: false,
    content,
    extensions: paperExtensions({
      overrides: {
        dataBlock: DataBlock.extend({ addNodeView: () => ReactNodeViewRenderer(DataBlockView) }),
        image: PaperImage.extend({ addNodeView: () => ReactNodeViewRenderer(ImageView) }),
        callout: Callout.extend({ addNodeView: () => ReactNodeViewRenderer(CalloutView) }),
      },
    }),
    editorProps: { attributes: { class: 'paper-prose paper-prose-sm' } },
  }, [content]);
  return <EditorContent editor={editor} />;
}

export function PaperVersionHistory({ paperId, open, onOpenChange }: { paperId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [versions, setVersions] = useState<Version[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ id: string; content: Record<string, unknown> } | null>(null);
  const content = loaded && loaded.id === selected ? loaded.content : null;
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/papers/${paperId}/versions`);
    const data = await res.json();
    setVersions(data.versions ?? []);
  }, [paperId]);

  useEffect(() => {
    // Fetch when opened; the list is set once the response lands.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) void load();
  }, [open, load]);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    void fetch(`/api/papers/${paperId}/versions/${selected}`).then(async (r) => {
      const data = await r.json();
      if (!cancelled && data.content) setLoaded({ id: selected, content: data.content });
    });
    return () => {
      cancelled = true;
    };
  }, [paperId, selected]);

  const saveNow = async () => {
    const label = window.prompt('Name this version', '') ?? undefined;
    if (label === undefined) return;
    setBusy(true);
    const res = await fetch(`/api/papers/${paperId}/versions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label }) }).catch(() => null);
    setBusy(false);
    const body = ((await res?.json().catch(() => null)) ?? {}) as { error?: string; unchanged?: boolean };
    if (!res?.ok) toast.error(body.error ?? 'Could not save a version');
    else if (body.unchanged) toast.success('No changes since the last version');
    else toast.success('Version saved');
    void load();
  };

  const restore = async (v: Version) => {
    if (!confirm(`Restore version ${v.version_number}? Everyone with the paper open sees it change; the current text stays in history.`)) return;
    setBusy(true);
    const res = await fetch(`/api/papers/${paperId}/versions/${v.id}/restore`, { method: 'POST' });
    setBusy(false);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      return toast.error(res.status === 413 && body?.error ? body.error : 'Could not restore');
    }
    toast.success(`Restored version ${v.version_number}`);
    setSelected(null);
    void load();
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl">
        <SheetHeader className="border-b p-4">
          <SheetTitle className="flex items-center gap-2"><History className="h-4 w-4" /> Version history</SheetTitle>
          <SheetDescription>Autosaved every 10 minutes of editing, after query’s edits, and whenever you save one.</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1">
          <div className="w-64 shrink-0 overflow-y-auto border-r p-2">
            <Button size="sm" variant="outline" className="mb-2 w-full" onClick={saveNow} disabled={busy}><Save className="h-3.5 w-3.5" /> Save a version</Button>
            {versions.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelected(v.id)}
                className={cn('mb-1 w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent', selected === v.id && 'bg-accent')}
              >
                <span className="flex items-center gap-1 font-medium">
                  {v.author_kind === 'agent' && <Sparkles className="h-3 w-3 text-violet-500" />}
                  {describe(v)}
                </span>
                <span className="block text-xs text-muted-foreground">
                  v{v.version_number} · {formatDate(v.created_at)}{v.author_email ? ` · ${v.author_email.split('@')[0]}` : ''} · {v.words} words
                </span>
              </button>
            ))}
          </div>
          <div className="min-w-0 flex-1 overflow-y-auto p-6">
            {selected && content ? (
              <>
                <div className="mb-4 flex justify-end">
                  <Button size="sm" onClick={() => restore(versions.find((v) => v.id === selected)!)} disabled={busy}><RotateCcw className="h-3.5 w-3.5" /> Restore this version</Button>
                </div>
                <PaperContext.Provider value={{ paperId, canEdit: false, canRun: false, askQuery: () => {}, openThread: () => {}, resolveSuggestion: () => {} }}>
                  <Preview content={content} />
                </PaperContext.Provider>
              </>
            ) : (
              <p className="py-20 text-center text-sm text-muted-foreground">Pick a version to preview it</p>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
