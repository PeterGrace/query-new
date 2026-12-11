'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

type EmailStatus =
  | { configured: true; sender: { source: 'org-config' | 'env'; provider: 'resend' | 'smtp'; from: string } }
  | { configured: false; error: string | null };

const PROVIDER_LABEL = { resend: 'Resend', smtp: 'SMTP' } as const;

/** Admin-only: which sender transactional email uses, and a button that sends a test email to yourself. */
export function TestEmailSender() {
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // The last send's failure stays on screen: a toast alone is easy to miss.
  const [sendError, setSendError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/test-email');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Could not load the email settings');
      setStatus(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load the email settings');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async () => {
    setSending(true);
    setSendError(null);
    try {
      const res = await fetch('/api/admin/test-email', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not send the test email');
      toast.success(`Test email sent to ${data.to}`);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Could not send the test email');
    } finally {
      setSending(false);
    }
  };

  if (loadError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {loadError}
      </p>
    );
  }
  if (!status) return <p className="text-sm text-muted-foreground">Loading…</p>;

  if (!status.configured) {
    return status.error ? (
      <p role="alert" className="text-sm text-destructive">
        Email can&apos;t be sent: {status.error}
      </p>
    ) : (
      <p className="text-sm text-muted-foreground">
        Not set up: save a sender in Settings → Admin → Email. Features that send email stay off until then.
      </p>
    );
  }

  const { sender } = status;
  return (
    <div className="space-y-3">
      <p className="text-sm">
        Sending from <span className="font-medium">{sender.from}</span> through {PROVIDER_LABEL[sender.provider]} (
        {sender.source === 'org-config' ? 'org config' : 'deployment settings'}).
      </p>
      <Button size="sm" onClick={send} disabled={sending}>
        {sending ? 'Sending…' : 'Send test email'}
      </Button>
      {sendError && (
        <p role="alert" className="text-sm text-destructive">
          {sendError}
        </p>
      )}
    </div>
  );
}
