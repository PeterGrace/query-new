'use client';

import { useMemo, useRef, useState } from 'react';
import { Check, Loader2, Pencil, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useCustomFonts } from '@/hooks/useCustomFonts';
import { cssFamilyName } from '@/lib/fonts/css';
import {
  MAX_FONT_BYTES,
  type CustomFontSummary,
  type FontSelection,
  type FontStyle,
} from '@/lib/fonts/types';

const ACCEPT = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';
const SAMPLE = 'The quick brown fox jumps over the lazy dog. 0123456789';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** "300–800" for a variable face, "400" for a static one. */
function formatWeight(weight: string): string {
  const [lo, hi] = weight.split(' ');
  return hi ? `${lo}–${hi}` : lo;
}

function faceLabel(font: CustomFontSummary): string {
  return `${font.style === 'italic' ? 'Italic' : 'Regular'} · ${formatWeight(font.weight)}`;
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    return typeof data?.error === 'string' ? data.error : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Settings → Typography. Upload font files, preview each family in place, and
 * pick which family styles body text and headings in this browser.
 */
export function FontManager() {
  const { fonts, families, selection, setSlot, loading, refresh } = useCustomFonts();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState<CustomFontSummary | null>(null);

  const facesByFamily = useMemo(() => {
    const map = new Map<string, CustomFontSummary[]>();
    for (const font of fonts) {
      const list = map.get(font.family) ?? [];
      list.push(font);
      map.set(font.family, list);
    }
    return map;
  }, [fonts]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    let added = 0;
    try {
      for (const file of Array.from(files)) {
        if (file.size > MAX_FONT_BYTES) {
          toast.error(`${file.name} is larger than ${formatBytes(MAX_FONT_BYTES)}`);
          continue;
        }
        const body = new FormData();
        body.append('file', file);
        const res = await fetch('/api/fonts', { method: 'POST', body });
        if (!res.ok) {
          toast.error(`${file.name}: ${await readError(res, 'upload failed')}`);
          continue;
        }
        const data: { font: CustomFontSummary; detected_from: 'tables' | 'filename' } =
          await res.json();
        added += 1;
        if (data.detected_from === 'filename') {
          toast.message(`Added ${data.font.family} (${faceLabel(data.font)})`, {
            description: 'Details were guessed from the filename — check them with the pencil.',
          });
        } else {
          toast.success(`Added ${data.font.family} (${faceLabel(data.font)})`);
        }
      }
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
      if (added > 0) await refresh();
    }
  };

  const handleDelete = async (font: CustomFontSummary) => {
    const res = await fetch(`/api/fonts/${encodeURIComponent(font.id)}`, { method: 'DELETE' });
    if (!res.ok) {
      toast.error(await readError(res, 'Could not delete font'));
      return;
    }
    toast.success(`Removed ${font.family} ${font.style === 'italic' ? 'Italic' : 'Regular'}`);
    await refresh();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <Button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
        >
          {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
          {uploading ? 'Uploading…' : 'Upload font files'}
        </Button>
        <p className="text-xs text-muted-foreground">
          Family, italic and weight range are read from the file. Upload the regular and italic
          files of a family together and they group automatically.
        </p>
      </div>

      <SlotPicker
        label="Default"
        description="Geist — the app's built-in font"
        family={null}
        selection={selection}
        onSelect={setSlot}
      >
        <p className="text-2xl leading-snug">{SAMPLE}</p>
      </SlotPicker>

      {loading && families.length === 0 ? (
        <p className="text-sm text-muted-foreground">Loading fonts…</p>
      ) : null}

      {families.map((family) => {
        const faces = facesByFamily.get(family) ?? [];
        const hasItalic = faces.some((f) => f.style === 'italic');
        const hasRegular = faces.some((f) => f.style === 'normal');
        const cssFamily = cssFamilyName(family);
        return (
          <SlotPicker
            key={family}
            label={family}
            description={faces.map(faceLabel).join(' · ')}
            family={family}
            selection={selection}
            onSelect={setSlot}
          >
            <div className="space-y-2" style={{ fontFamily: `${cssFamily}, serif` }}>
              <p className="text-4xl leading-none">Aa Bb Cc</p>
              {hasRegular ? <p className="text-2xl leading-snug">{SAMPLE}</p> : null}
              {hasItalic ? (
                <p className="text-2xl italic leading-snug">{SAMPLE}</p>
              ) : null}
              <p className="text-base leading-relaxed text-muted-foreground">
                Body copy at the app&apos;s reading size: Snowflake identifiers, revenue tables and
                long emails all have to stay legible here.{' '}
                <strong className="font-semibold text-foreground">Bold weight</strong> and{' '}
                <span className="font-light">light weight</span> come from the variable axis.
              </p>
            </div>
            <ul className="mt-3 flex flex-wrap gap-2">
              {faces.map((font) => (
                <li
                  key={font.id}
                  className="flex items-center gap-1 rounded-md border bg-muted/40 py-1 pl-2.5 pr-1 text-xs"
                >
                  <span className="font-medium">{faceLabel(font)}</span>
                  <span className="text-muted-foreground" title={font.file_name}>
                    {formatBytes(font.byte_size)}
                  </span>
                  {font.can_manage ? (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Edit ${font.family} ${faceLabel(font)}`}
                        onClick={() => setEditing(font)}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="text-destructive hover:text-destructive"
                        aria-label={`Delete ${font.family} ${faceLabel(font)}`}
                        onClick={() => handleDelete(font)}
                      >
                        <Trash2 />
                      </Button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          </SlotPicker>
        );
      })}

      <FontEditDialog font={editing} onClose={() => setEditing(null)} onSaved={refresh} />
    </div>
  );
}

interface SlotPickerProps {
  label: string;
  description: string;
  /** `null` is the built-in default row. */
  family: string | null;
  selection: FontSelection;
  onSelect: (slot: keyof FontSelection, family: string | null) => void;
  children: React.ReactNode;
}

/** One family (or the default) with a preview and the Body / Headings toggles. */
function SlotPicker({ label, description, family, selection, onSelect, children }: SlotPickerProps) {
  const slots: Array<{ key: keyof FontSelection; label: string }> = [
    { key: 'body', label: 'Body text' },
    { key: 'heading', label: 'Headings' },
  ];
  const isActive = (slot: keyof FontSelection) => selection[slot] === family;

  return (
    <section className="rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-medium">{label}</h3>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <div className="flex gap-2" role="group" aria-label={`Use ${label} for`}>
          {slots.map((slot) => {
            const active = isActive(slot.key);
            return (
              <Button
                key={slot.key}
                type="button"
                size="sm"
                variant={active ? 'default' : 'outline'}
                aria-pressed={active}
                onClick={() => onSelect(slot.key, family)}
                className={cn(active && 'pointer-events-none')}
              >
                {active ? <Check /> : null}
                {slot.label}
              </Button>
            );
          })}
        </div>
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

interface FontEditDialogProps {
  font: CustomFontSummary | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

/** Corrects a face's detected family / style / weight. */
function FontEditDialog({ font, onClose, onSaved }: FontEditDialogProps) {
  const [family, setFamily] = useState('');
  const [style, setStyle] = useState<FontStyle>('normal');
  const [weight, setWeight] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  // Seed the form when a different face is opened. Done during render rather
  // than in an effect so the first paint already shows the right values.
  if (font && loadedFor !== font.id) {
    setLoadedFor(font.id);
    setFamily(font.family);
    setStyle(font.style);
    setWeight(font.weight);
  }

  const handleSave = async () => {
    if (!font) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/fonts/${encodeURIComponent(font.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ family, style, weight }),
      });
      if (!res.ok) {
        toast.error(await readError(res, 'Could not save'));
        return;
      }
      toast.success('Font updated');
      await onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={font !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit font face</DialogTitle>
          <DialogDescription>
            {font?.file_name}. Faces with the same family name are grouped and used together.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="font-family">Family name</Label>
            <Input
              id="font-family"
              value={family}
              onChange={(e) => setFamily(e.target.value)}
              placeholder="Faustina"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="font-style">Style</Label>
              <select
                id="font-style"
                value={style}
                onChange={(e) => setStyle(e.target.value as FontStyle)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm md:h-9"
              >
                <option value="normal">Regular</option>
                <option value="italic">Italic</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="font-weight">Weight</Label>
              <Input
                id="font-weight"
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                placeholder="400 or 100 900"
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" onClick={handleSave} disabled={saving || !family.trim()}>
            {saving ? <Loader2 className="animate-spin" /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
