'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { orgSecretRef } from '@/lib/org-config/secret-names';
import { OrgSecretInput } from './OrgSecretInput';

const COPIED_RESET_MS = 2000;

interface SecretSummary {
  name: string;
  updatedAt: string;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function deleteConfirmation(name: string, referencedNames: string[] | null): string {
  if (referencedNames === null) {
    return `Delete "${name}"? The org config couldn't be checked, so it may still use secret:${name}. This can't be undone.`;
  }
  if (referencedNames.includes(name)) {
    return `The current org config uses secret:${name}. Deleting it breaks whatever uses it until you add it again or change the config. Delete "${name}" anyway?`;
  }
  return `Delete "${name}"? This can't be undone.`;
}

/** Admin-only org secrets: list, add, rotate, delete. Values are write-only. */
export function OrgSecretsManager() {
  const [secrets, setSecrets] = useState<SecretSummary[]>([]);
  const [referencedNames, setReferencedNames] = useState<string[] | null>([]);
  const [loading, setLoading] = useState(true);
  // Set when the list couldn't be loaded: the form stays hidden, since
  // without the list it can't tell an add from a rotation.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  const [rotating, setRotating] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch('/api/admin/org-secrets');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not load secrets');
      setAvailable(data.available !== false);
      setSecrets(data.secrets ?? []);
      setReferencedNames(data.referencedNames ?? null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load secrets');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const handleDelete = async (name: string) => {
    if (!confirm(deleteConfirmation(name, referencedNames))) return;
    // The server refuses to delete a secret in use without force=1; send it
    // only when the confirmation above warned about that.
    const warned = referencedNames === null || referencedNames.includes(name);
    try {
      const res = await fetch(`/api/admin/org-secrets/${encodeURIComponent(name)}${warned ? '?force=1' : ''}`, { method: 'DELETE' });
      if (!res.ok) {
        // 404: someone else deleted it. 409: the config started using it. Either
        // way the list is stale, not just this row.
        if (res.status === 404 || res.status === 409) void load();
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? 'Could not delete secret');
      }
      toast.success(`Deleted "${name}"`);
      setSecrets((prev) => prev.filter((s) => s.name !== name));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete secret');
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(null), COPIED_RESET_MS);
    } catch (err) {
      console.error('[OrgSecretsManager] Copy failed:', err);
      toast.error('Failed to copy to clipboard');
    }
  };

  const names = secrets.map((s) => s.name);

  if (!available) {
    return (
      <p className="text-sm text-muted-foreground">
        Org secrets are off on this deployment: ENCRYPTION_SECRET, the key they are encrypted with, isn&apos;t set.
      </p>
    );
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading…</p>;

  if (loadError) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm text-destructive">
          {loadError}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setLoading(true);
            void load();
          }}
        >
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <OrgSecretInput existingNames={names} onSaved={() => void load()} onStale={() => void load()} />

      {secrets.length === 0 ? (
        <p className="text-sm text-muted-foreground">No secrets yet.</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {secrets.map((secret) => {
            const ref = orgSecretRef(secret.name);
            const inUse = referencedNames?.includes(secret.name);
            return (
              <li key={secret.name} className="space-y-3 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <KeyRound className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{secret.name}</p>
                      <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                        <code className="rounded bg-muted px-1.5 py-0.5">{ref}</code>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5"
                          onClick={() => copy(ref)}
                          aria-label={`Copy ${ref}`}
                          title="Copy reference for the org config"
                        >
                          {copied === ref ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        </Button>
                        · updated {formatDate(secret.updatedAt)}
                        {inUse && <> · used by the org config</>}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setRotating((cur) => (cur === secret.name ? null : secret.name))}
                      aria-label={`Rotate ${secret.name}`}
                      title="Replace the value"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleDelete(secret.name)}
                      aria-label={`Delete ${secret.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                {rotating === secret.name && (
                  <OrgSecretInput
                    name={secret.name}
                    existingNames={names}
                    autoFocus
                    onCancel={() => setRotating(null)}
                    onSaved={() => {
                      setRotating(null);
                      void load();
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
