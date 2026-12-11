'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface TypedConfirmDeleteProps {
  /** What the person must type, exactly, to enable the button. */
  expected: string;
  /** Names what to type, e.g. "the organization's slug". */
  what: string;
  buttonLabel: string;
  /** Sends the request; resolves on success, rejects with the message to show. */
  onConfirm: (typed: string) => Promise<void>;
}

/** A destructive action behind typing a value: the button stays off until it matches, and a refusal stays on screen. */
export function TypedConfirmDelete({ expected, what, buttonLabel, onConfirm }: TypedConfirmDeleteProps) {
  const inputId = useId();
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim() === expected;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!matches || pending) return;
    setPending(true);
    setError(null);
    try {
      await onConfirm(typed.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setPending(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor={inputId}>
          Type {what}, <span className="font-mono font-semibold">{expected}</span>, to confirm
        </Label>
        <Input id={inputId} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" variant="destructive" disabled={!matches || pending}>
        {pending ? 'Deleting…' : buttonLabel}
      </Button>
    </form>
  );
}

/** POSTs (or DELETEs) JSON and throws the server's error message on a refusal. */
export async function sendDeletion(url: string, method: 'POST' | 'DELETE', body: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not delete');
  return data;
}
