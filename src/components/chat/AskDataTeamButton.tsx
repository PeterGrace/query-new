'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from 'sonner';

interface AskDataTeamButtonProps {
  sessionId: string;
  messageId: string;
}

// Asked once per page load, not once per message: the name of the channel the
// org's config names for the data team (integrations.slack, /api/slack/status),
// null when none. The server picks the channel; this shows its name and says
// which name it showed, so the server can refuse one that has since changed.
let dataTeamChannelName: Promise<string | null> | null = null;
function fetchDataTeamChannelName(): Promise<string | null> {
  // A failed answer (network or non-ok) isn't kept, so the next button asks again.
  dataTeamChannelName ??= fetch('/api/slack/status')
    .then((res) => {
      if (!res.ok) throw new Error(`status ${res.status}`);
      return res.json();
    })
    .then((data) => {
      const name = data?.dataTeam?.name;
      return typeof name === 'string' && name ? name : null;
    })
    .catch(() => {
      dataTeamChannelName = null;
      return null;
    });
  return dataTeamChannelName;
}

export function AskDataTeamButton({ sessionId, messageId }: AskDataTeamButtonProps) {
  const [channelName, setChannelName] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let live = true;
    void fetchDataTeamChannelName().then((found) => {
      if (live) setChannelName(found);
    });
    return () => {
      live = false;
    };
  }, []);

  const handleSend = async () => {
    setSending(true);
    try {
      const res = await fetch('/api/share-events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          messageId,
          type: 'ask_data_team',
          destination: 'slack',
          slackChannelName: channelName,
          note: note || undefined,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        if (res.status === 409) {
          // The channel changed since this page asked: name the current one
          // before Send is enabled again. With no answer the dialog and the
          // note stay as they are, and the next send is refused again.
          dataTeamChannelName = null;
          const current = await fetchDataTeamChannelName();
          if (current) setChannelName(current);
        }
        throw new Error(data.error || 'Failed to send');
      }

      toast.success(`Message sent to #${channelName}`);
      setNote('');
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  if (!channelName) return null;

  return (
    <>
      <Button variant="chip" size="chip" onClick={() => setOpen(true)}>
        <HelpIcon className="size-3.5" />
        Ask Data Team
      </Button>

      <Dialog open={open} onOpenChange={(v) => { if (!v) setNote(''); setOpen(v); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ask the Data Team</DialogTitle>
            <DialogDescription>
              Send a message to <span className="font-medium">#{channelName}</span> on Slack with a link to this conversation.
            </DialogDescription>
          </DialogHeader>

          <Textarea
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a note (optional) — what do you need help with?"
            maxLength={2000}
            rows={3}
            className="resize-none"
          />

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => { setNote(''); setOpen(false); }} disabled={sending}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleSend} disabled={sending}>
              {sending ? 'Sending...' : `Send to #${channelName}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function HelpIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </svg>
  );
}
