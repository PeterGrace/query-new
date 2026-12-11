'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { ArtifactReaction, ReactionSummary, CollaborationTarget } from '@/types';
import { useAuth } from './useAuth';

const POLL_INTERVAL_MS = 5000;

export function useReactions(target: CollaborationTarget, { poll = false }: { poll?: boolean } = {}) {
  const [reactions, setReactions] = useState<ArtifactReaction[]>([]);
  const [loading, setLoading] = useState(false);
  const { user } = useAuth();
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const targetKey = target.artifactId || target.messageId;
  const paramName = target.artifactId ? 'artifactId' : 'messageId';
  const shareId = target.shareId;
  const shareParam = shareId ? `&shareId=${encodeURIComponent(shareId)}` : '';

  const fetchReactions = useCallback(async () => {
    if (!targetKey) return;

    setLoading(true);
    try {
      const response = await fetch(`/api/reactions?${paramName}=${targetKey}${shareParam}`);
      const data = await response.json();
      if (response.ok) {
        setReactions(data.reactions || []);
      }
    } catch (err) {
      console.error('Failed to fetch reactions:', err);
    } finally {
      setLoading(false);
    }
  }, [targetKey, paramName, shareParam]);

  useEffect(() => {
    fetchReactions();
  }, [fetchReactions]);

  // Poll for changes only when explicitly enabled
  useEffect(() => {
    if (!targetKey || !poll) return;

    pollRef.current = setInterval(fetchReactions, POLL_INTERVAL_MS);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [targetKey, fetchReactions, poll]);

  const toggleReaction = useCallback(async (emoji: string) => {
    if (!targetKey) return;

    const body: Record<string, string> = { emoji };
    if (target.artifactId) body.artifactId = target.artifactId;
    if (target.messageId) body.messageId = target.messageId;
    if (shareId) body.shareId = shareId;

    const response = await fetch('/api/reactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const data = await response.json();
      throw new Error(data.error || 'Failed to toggle reaction');
    }

    const data = await response.json();

    // Optimistic update
    if (data.action === 'removed') {
      setReactions(prev =>
        prev.filter(r => !(r.emoji === emoji && r.user_id === user?.id))
      );
    } else if (data.action === 'added' && data.reaction) {
      setReactions(prev => [...prev, data.reaction]);
    }
  }, [targetKey, target.artifactId, target.messageId, shareId, user?.id]);

  // Compute reaction summaries
  const summaries: ReactionSummary[] = useMemo(() => {
    const emojiMap = new Map<string, { user_ids: string[] }>();

    for (const r of reactions) {
      const existing = emojiMap.get(r.emoji);
      if (existing) {
        existing.user_ids.push(r.user_id);
      } else {
        emojiMap.set(r.emoji, { user_ids: [r.user_id] });
      }
    }

    return Array.from(emojiMap.entries()).map(([emoji, data]) => ({
      emoji,
      count: data.user_ids.length,
      user_ids: data.user_ids,
      has_reacted: user?.id ? data.user_ids.includes(user.id) : false,
    }));
  }, [reactions, user]);

  return {
    reactions,
    summaries,
    loading,
    toggleReaction,
  };
}
