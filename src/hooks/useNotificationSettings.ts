'use client';

import { useCallback, useEffect, useState } from 'react';

export interface NotificationSettings {
  emailNotifications: boolean;
  /** False while the org has no email sender: the email choice can't take effect. */
  emailAvailable: boolean;
  /** A Slack DM for new comments in your threads. */
  slackThreadNotifications: boolean;
  /** False while the org has no Slack app: the Slack choice can't take effect. */
  slackAvailable: boolean;
}

type Choice = 'emailNotifications' | 'slackThreadNotifications';

/** The notifications panel's settings, fetched when the settings view mounts. */
export function useNotificationSettings() {
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [failed, setFailed] = useState(false);
  // One save at a time: the switches are disabled while one is in flight, so a
  // quick on→off can't land out of order and leave a channel on after opting out.
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch('/api/notifications/settings').catch(() => null);
      if (cancelled) return;
      if (!res?.ok) {
        setFailed(true);
        return;
      }
      setSettings(await res.json());
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** Saves one choice, showing it at once and reverting if the save fails. */
  const save = useCallback(async (choice: Choice, on: boolean) => {
    setSettings((s) => (s ? { ...s, [choice]: on } : s));
    setSaving(true);
    const res = await fetch('/api/notifications/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [choice]: on }),
    }).catch(() => null);
    if (!res?.ok) setSettings((s) => (s ? { ...s, [choice]: !on } : s));
    setSaving(false);
  }, []);

  const setEmailNotifications = useCallback((on: boolean) => save('emailNotifications', on), [save]);
  const setSlackThreadNotifications = useCallback((on: boolean) => save('slackThreadNotifications', on), [save]);

  return { settings, failed, saving, setEmailNotifications, setSlackThreadNotifications };
}
