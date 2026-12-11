'use client';

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { Loader2, Plus, Save, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { QueryWordmark } from '@/components/brand/QueryLogo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { brandAssetRef, type BrandAssetKind } from '@/lib/org-config/brand-asset-ref';
import { isSafeCssValue } from '@/lib/org-config/css-value';
import { SaveCompanyFirst } from './SaveCompanyFirst';

// Settings → Admin → Branding, over GET/PUT /api/admin/branding and
// POST /api/admin/brand-assets/[kind]. The preview applies the theme to a
// sample of the UI as the admin types; nothing changes for anyone until Save.

type ThemeMode = 'light' | 'dark';
type ThemeRows = { name: string; value: string }[];

interface BrandingSettingsData {
  productName: string;
  logoUrl?: string;
  faviconUrl?: string;
  theme: Record<ThemeMode, Record<string, string>>;
}

interface AssetInfo {
  contentType: string;
  sha256: string;
  byteSize: number;
  createdAt: string;
  createdBy: string | null;
}

interface Loaded {
  version: number | null;
  packOwned: boolean;
  branding: BrandingSettingsData | null;
  companyName: string | null;
  error: string | null;
  assets: Record<BrandAssetKind, AssetInfo | null>;
}

/** Where an image comes from: none, the uploaded one ("asset:logo"), or an https URL. */
type ImageSource = 'none' | 'upload' | 'url';

const IMAGES: { kind: BrandAssetKind; label: string; hint: string; accept: string }[] = [
  { kind: 'logo', label: 'Logo', hint: 'Shown in the header instead of the Query logo. PNG or WebP, up to 256 KB.', accept: 'image/png,image/webp' },
  { kind: 'favicon', label: 'Favicon', hint: 'The browser tab icon. PNG, WebP or ICO, up to 64 KB.', accept: 'image/png,image/webp,image/x-icon,.ico' },
];

// The custom properties the UI reads most (src/app/globals.css), offered as suggestions.
const THEME_SUGGESTIONS = ['primary', 'primary-foreground', 'background', 'foreground', 'accent', 'accent-foreground', 'muted', 'border', 'ring'];
const THEME_MODES: ThemeMode[] = ['light', 'dark'];

function sourceOf(value: string | undefined, kind: BrandAssetKind): ImageSource {
  if (!value) return 'none';
  return value === brandAssetRef(kind) ? 'upload' : 'url';
}

function rowsOf(vars: Record<string, string> | undefined): ThemeRows {
  return Object.entries(vars ?? {}).map(([name, value]) => ({ name, value }));
}

/** What the API takes: rows without a name are dropped, names without the "--" a user may type. */
function recordOf(rows: ThemeRows): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const name = row.name.trim().replace(/^--/, '');
    if (name) out[name] = row.value.trim();
  }
  return out;
}

/** The overrides the preview can apply: the same values brandingStyleSheet would write. */
function previewStyle(rows: ThemeRows): CSSProperties {
  const style: Record<string, string> = {};
  for (const [name, value] of Object.entries(recordOf(rows))) {
    if (/^[a-z0-9-]+$/.test(name) && isSafeCssValue(value)) style[`--${name}`] = value;
  }
  return style as CSSProperties;
}

function adminAssetUrl(kind: BrandAssetKind, asset: AssetInfo): string {
  // The hash keeps the browser from showing the previous upload.
  return `/api/admin/brand-assets/${kind}?v=${asset.sha256}`;
}

export function BrandingSettings() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [productName, setProductName] = useState('');
  const [sources, setSources] = useState<Record<BrandAssetKind, ImageSource>>({ logo: 'none', favicon: 'none' });
  const [urls, setUrls] = useState<Record<BrandAssetKind, string>>({ logo: '', favicon: '' });
  const [theme, setTheme] = useState<Record<ThemeMode, ThemeRows>>({ light: [], dark: [] });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<{ message: string; issues: string[]; stale: boolean } | null>(null);
  const id = useId();

  const load = useCallback(async () => {
    setLoadError(null);
    setSaveError(null);
    try {
      const res = await fetch('/api/admin/branding');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not load branding settings');
      setLoaded(data);
      const branding: BrandingSettingsData | null = data.branding;
      setProductName(branding?.productName ?? '');
      setSources({ logo: sourceOf(branding?.logoUrl, 'logo'), favicon: sourceOf(branding?.faviconUrl, 'favicon') });
      setUrls({
        logo: sourceOf(branding?.logoUrl, 'logo') === 'url' ? (branding?.logoUrl ?? '') : '',
        favicon: sourceOf(branding?.faviconUrl, 'favicon') === 'url' ? (branding?.faviconUrl ?? '') : '',
      });
      setTheme({ light: rowsOf(branding?.theme.light), dark: rowsOf(branding?.theme.dark) });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load branding settings');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const imageValue = (kind: BrandAssetKind): string | undefined => {
    if (sources[kind] === 'upload') return brandAssetRef(kind);
    if (sources[kind] === 'url') return urls[kind].trim() || undefined;
    return undefined;
  };

  const handleUploaded = (kind: BrandAssetKind, asset: AssetInfo) => {
    setLoaded((prev) => (prev ? { ...prev, assets: { ...prev.assets, [kind]: asset } } : prev));
    setSources((prev) => ({ ...prev, [kind]: 'upload' }));
  };

  const handleSave = async () => {
    if (!loaded?.version) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch('/api/admin/branding', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: loaded.version,
          branding: {
            productName: productName.trim(),
            logoUrl: imageValue('logo'),
            faviconUrl: imageValue('favicon'),
            theme: { light: recordOf(theme.light), dark: recordOf(theme.dark) },
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError({
          message: data.error ?? 'Could not save',
          issues: (data.issues ?? []).map((i: { path?: string; message: string }) => (i.path ? `${i.path}: ${i.message}` : i.message)),
          stale: res.status === 409,
        });
        return;
      }
      toast.success('Branding saved');
      await load();
    } catch {
      setSaveError({ message: 'Could not save', issues: [], stale: false });
    } finally {
      setSaving(false);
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

  if (!loaded) return <p className="text-sm text-muted-foreground">Loading…</p>;

  if (loaded.version === null) {
    return (
      <SaveCompanyFirst meanwhile="this deployment uses its default branding" then="edit branding here" />
    );
  }
  if (!loaded.branding) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">
          The stored branding settings don&apos;t validate, so they can&apos;t be edited here. Fix them through the org
          config import.
        </p>
        {loaded.error && <pre className="whitespace-pre-wrap text-xs text-muted-foreground">{loaded.error}</pre>}
      </div>
    );
  }

  const previewLogo = (() => {
    if (sources.logo === 'upload') return loaded.assets.logo ? adminAssetUrl('logo', loaded.assets.logo) : null;
    if (sources.logo === 'url' && /^https:\/\//.test(urls.logo.trim())) return urls.logo.trim();
    return null;
  })();

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        void handleSave();
      }}
    >
      {loaded.packOwned && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          This config comes from the deployment&apos;s pack. Saving makes this config admin-owned; the pack will no
          longer re-sync.
        </p>
      )}
      <div className="space-y-2">
        <Label htmlFor={`${id}-product`}>Product name</Label>
        <Input
          id={`${id}-product`}
          value={productName}
          onChange={(e) => setProductName(e.target.value)}
          placeholder="query.new"
          maxLength={60}
          className="max-w-sm"
        />
        <p className="text-xs text-muted-foreground">In the header, page titles and the agent&apos;s prompts.</p>
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">Company name</p>
        <p className="text-sm">{loaded.companyName ?? <span className="text-muted-foreground">Not set</span>}</p>
        <p className="text-xs text-muted-foreground">
          Edited in{' '}
          <Link href="/settings/admin/company" className="underline">
            Company &amp; sign-in
          </Link>
          .
        </p>
      </div>
      {IMAGES.map((image) => (
        <ImageField
          key={image.kind}
          {...image}
          source={sources[image.kind]}
          url={urls[image.kind]}
          asset={loaded.assets[image.kind]}
          onSource={(source) => setSources((prev) => ({ ...prev, [image.kind]: source }))}
          onUrl={(url) => setUrls((prev) => ({ ...prev, [image.kind]: url }))}
          onUploaded={(asset) => handleUploaded(image.kind, asset)}
        />
      ))}
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Theme</legend>
        <p className="text-xs text-muted-foreground">
          Overrides of the UI&apos;s CSS custom properties, by name without &quot;--&quot; (e.g. primary: #0B5FFF). Empty
          keeps the built-in theme.
        </p>
        <datalist id={`${id}-theme-names`}>
          {THEME_SUGGESTIONS.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        {THEME_MODES.map((mode) => (
          <ThemeEditor
            key={mode}
            mode={mode}
            rows={theme[mode]}
            listId={`${id}-theme-names`}
            onChange={(rows) => setTheme((prev) => ({ ...prev, [mode]: rows }))}
          />
        ))}
      </fieldset>
      <div className="space-y-2">
        <p className="text-sm font-medium">Preview</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {THEME_MODES.map((mode) => (
            <Preview
              key={mode}
              mode={mode}
              style={previewStyle(theme[mode])}
              productName={productName.trim() || 'query.new'}
              companyName={loaded.companyName}
              logoUrl={previewLogo}
            />
          ))}
        </div>
      </div>
      {saveError && (
        <div role="alert" className="space-y-1 text-sm text-destructive">
          <p>{saveError.message}</p>
          {saveError.issues.length > 0 && (
            <ul className="list-disc pl-5 text-xs">
              {saveError.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
          {saveError.stale && (
            <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
              Reload
            </Button>
          )}
        </div>
      )}
      <Button type="submit" disabled={saving}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Save
      </Button>
    </form>
  );
}

function ImageField({
  kind,
  label,
  hint,
  accept,
  source,
  url,
  asset,
  onSource,
  onUrl,
  onUploaded,
}: {
  kind: BrandAssetKind;
  label: string;
  hint: string;
  accept: string;
  source: ImageSource;
  url: string;
  asset: AssetInfo | null;
  onSource: (source: ImageSource) => void;
  onUrl: (url: string) => void;
  onUploaded: (asset: AssetInfo) => void;
}) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const upload = async (file: File) => {
    setUploading(true);
    setUploadError(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await fetch(`/api/admin/brand-assets/${kind}`, { method: 'POST', body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setUploadError(data.error ?? 'Could not upload');
        return;
      }
      onUploaded(data.asset);
      toast.success(`${label} uploaded`);
    } catch {
      setUploadError('Could not upload');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="flex flex-wrap gap-4 text-sm">
        {(
          [
            ['none', kind === 'logo' ? 'None (Query logo)' : 'Default'],
            ['upload', 'Uploaded image'],
            ['url', 'Image URL'],
          ] as const
        ).map(([value, text]) => (
          <label key={value} className="flex items-center gap-1.5">
            <input type="radio" name={`${id}-source`} value={value} checked={source === value} onChange={() => onSource(value)} />
            {text}
          </label>
        ))}
      </div>
      {source === 'url' && (
        <Input
          aria-label={`${label} URL`}
          value={url}
          onChange={(e) => onUrl(e.target.value)}
          placeholder="https://cdn.acme.com/logo.png"
          className="max-w-md"
        />
      )}
      {source === 'upload' && (
        <div className="flex flex-wrap items-center gap-3">
          {asset ? (
            // eslint-disable-next-line @next/next/no-img-element -- an admin-only route; next/image would proxy it
            <img src={adminAssetUrl(kind, asset)} alt={`Uploaded ${kind}`} className="h-8 w-auto rounded border bg-muted p-0.5" />
          ) : (
            <span className="text-xs text-muted-foreground">Nothing uploaded yet.</span>
          )}
          <input
            ref={fileRef}
            type="file"
            accept={accept}
            aria-label={`Upload ${kind}`}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
            }}
          />
          <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {asset ? 'Replace' : 'Upload'}
          </Button>
        </div>
      )}
      {source === 'upload' && asset && (
        <p className="text-xs text-muted-foreground">
          While saved as the uploaded image, a new upload reaches everyone within a few minutes.
        </p>
      )}
      {uploadError && (
        <p role="alert" className="text-xs text-destructive">
          {uploadError}
        </p>
      )}
    </fieldset>
  );
}

function ThemeEditor({
  mode,
  rows,
  listId,
  onChange,
}: {
  mode: ThemeMode;
  rows: ThemeRows;
  listId: string;
  onChange: (rows: ThemeRows) => void;
}) {
  const label = mode === 'light' ? 'Light' : 'Dark';
  const update = (index: number, next: { name: string; value: string }) => onChange(rows.map((r, i) => (i === index ? next : r)));
  return (
    <div className="space-y-2 rounded-md border p-3" role="group" aria-label={`${label} theme`}>
      <p className="text-sm">{label}</p>
      {rows.map((row, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <Input
            aria-label={`${label} property ${index + 1} name`}
            value={row.name}
            list={listId}
            onChange={(e) => update(index, { ...row, name: e.target.value })}
            placeholder="primary"
            className="w-48"
          />
          <Input
            aria-label={`${label} property ${index + 1} value`}
            value={row.value}
            onChange={(e) => update(index, { ...row, value: e.target.value })}
            placeholder="#0B5FFF"
            className="w-56"
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
            aria-label={`Remove ${label.toLowerCase()} property ${index + 1}`}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, { name: '', value: '' }])}>
        <Plus className="h-4 w-4" />
        Add {label.toLowerCase()} colour
      </Button>
    </div>
  );
}

function Preview({
  mode,
  style,
  productName,
  companyName,
  logoUrl,
}: {
  mode: ThemeMode;
  style: CSSProperties;
  productName: string;
  companyName: string | null;
  logoUrl: string | null;
}) {
  // .light / .dark carry each theme's built-in values (globals.css), so the
  // preview inherits neither the page's theme nor its saved overrides; the
  // draft's overrides go on top.
  return (
    <div className={mode}>
      <div
        data-testid={`preview-${mode}`}
        style={style}
        className="space-y-3 rounded-md border border-border bg-background p-3 text-foreground"
      >
        <div className="flex items-center justify-between border-b border-border pb-2">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- matches AppHeader, which renders the logo the same way
            <img src={logoUrl} alt={productName} className="h-6 w-auto" />
          ) : (
            <QueryWordmark label={productName} className="block h-5 w-auto" />
          )}
          <span className="text-xs text-muted-foreground">{mode === 'light' ? 'Light' : 'Dark'}</span>
        </div>
        <p className="text-sm">Ask {productName} about {companyName ?? 'your company'}&apos;s data.</p>
        <div className="flex gap-2">
          <span className="rounded-md bg-primary px-3 py-1 text-xs text-primary-foreground">Primary</span>
          <span className="rounded-md bg-accent px-3 py-1 text-xs text-accent-foreground">Accent</span>
          <span className="rounded-md bg-muted px-3 py-1 text-xs text-muted-foreground">Muted</span>
        </div>
      </div>
    </div>
  );
}
