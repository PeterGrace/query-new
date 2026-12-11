'use client';

import { useState, useEffect, useCallback } from 'react';

interface FeedbackEntry {
  messageId: string | null;
  rating: string;
}

export function useMessageFeedback(sessionId: string | null) {
  const [feedbackMap, setFeedbackMap] = useState<Map<string, 'positive' | 'negative'>>(new Map());

  useEffect(() => {
    if (!sessionId) return;

    fetch(`/api/message-feedback?sessionId=${sessionId}`)
      .then((r) => r.json())
      .then((data) => {
        const map = new Map<string, 'positive' | 'negative'>();
        for (const entry of (data.feedback ?? []) as FeedbackEntry[]) {
          if (entry.messageId) {
            map.set(entry.messageId, entry.rating as 'positive' | 'negative');
          }
        }
        setFeedbackMap(map);
      })
      .catch(() => {});
  }, [sessionId]);

  const submitFeedback = useCallback(
    async (messageId: string, rating: 'positive' | 'negative', comment?: string) => {
      if (!sessionId) return;

      setFeedbackMap((prev) => {
        const next = new Map(prev);
        next.set(messageId, rating);
        return next;
      });

      try {
        const res = await fetch('/api/message-feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messageId, sessionId, rating, comment }),
        });
        if (!res.ok) throw new Error();
      } catch {
        setFeedbackMap((prev) => {
          const next = new Map(prev);
          next.delete(messageId);
          return next;
        });
      }
    },
    [sessionId],
  );

  const removeFeedback = useCallback(
    async (messageId: string) => {
      if (!sessionId) return;

      const prev = feedbackMap.get(messageId);
      setFeedbackMap((m) => {
        const next = new Map(m);
        next.delete(messageId);
        return next;
      });

      try {
        const res = await fetch(`/api/message-feedback?messageId=${messageId}`, {
          method: 'DELETE',
        });
        if (!res.ok) throw new Error();
      } catch {
        if (prev) {
          setFeedbackMap((m) => {
            const next = new Map(m);
            next.set(messageId, prev);
            return next;
          });
        }
      }
    },
    [sessionId, feedbackMap],
  );

  return { feedbackMap, submitFeedback, removeFeedback };
}
