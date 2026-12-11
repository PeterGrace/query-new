'use client';

import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { ArtifactComment, CollaborationTarget } from '@/types';

const POLL_INTERVAL_MS = 5000;
// A list GET still unanswered after this is aborted, so a hung request can't
// hold off polling (which skips while one is in flight) for good.
const FETCH_TIMEOUT_MS = POLL_INTERVAL_MS * 3;

/**
 * Dispatched on window when one useComments sees its target's comments change
 * (its own edit, or a poll that found someone else's), so the others on the
 * same target refetch: a message's badge and its open thread are separate
 * instances, and the badge doesn't poll.
 */
const COMMENTS_CHANGED = 'qn:comments-changed';

interface CommentsChangedDetail {
  targetKey: string;
  source: string;
}

/**
 * What a list looks like to the user (comments, replies, content, resolution),
 * ignoring fields an optimistic update can't know, such as updated_at.
 */
function visibleState(list: ArtifactComment[]): string {
  return JSON.stringify(
    list.map((c) => [c.id, c.content, c.resolved_at ?? null, (c.replies ?? []).map((r) => [r.id, r.content])]),
  );
}

export function useComments(target: CollaborationTarget, { poll = false }: { poll?: boolean } = {}) {
  const [comments, setComments] = useState<ArtifactComment[]>([]);
  const [loading, setLoading] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // What this instance shows, including its own optimistic edits, so a poll
  // announces only changes it didn't make itself (those it already announced).
  const shown = useRef<ArtifactComment[]>([]);
  // The target whose list was last fetched: a poll before the first fetch of
  // a target has nothing to compare with.
  const fetchedTarget = useRef<string | null>(null);
  // Bumped by every fetch and by each of this instance's own changes, so a
  // response that started before either is stale: applying it would drop an
  // optimistic edit and announce it as someone else's change.
  const version = useRef(0);
  // The version the latest fetch started at: a response dropped only for an
  // own change still tells a later poll what the server held.
  const latestFetch = useRef(0);
  // The latest fetch, while in flight. A poll is skipped while it is in
  // flight: a newer fetch would supersede it, so a GET slower than the poll
  // interval would never land. The next poll runs up to an interval after it
  // settles; a hung GET is aborted after FETCH_TIMEOUT_MS so polling resumes.
  const inFlight = useRef<number | null>(null);
  // Aborts the latest fetch when the target switches or the hook unmounts.
  const fetchAbort = useRef<AbortController | null>(null);
  // Own changes awaiting their response. A list fetched meanwhile may already
  // hold the change, which would then be announced and applied twice.
  const pendingChanges = useRef(0);
  // A list response was dropped while an own change was pending, so what this
  // instance shows may lack someone else's change, or hold a change that failed.
  const droppedResponse = useRef(false);
  const instanceId = useId();

  useEffect(() => {
    shown.current = comments;
  }, [comments]);

  const targetKey = target.artifactId || target.messageId;
  const paramName = target.artifactId ? 'artifactId' : 'messageId';
  const shareId = target.shareId;
  const shareParam = shareId ? `&shareId=${encodeURIComponent(shareId)}` : '';

  const announceChange = useCallback(() => {
    if (!targetKey) return;
    window.dispatchEvent(
      new CustomEvent<CommentsChangedDetail>(COMMENTS_CHANGED, { detail: { targetKey, source: instanceId } }),
    );
  }, [targetKey, instanceId]);

  // A fetch made because another instance announced a change never announces
  // one itself, so instances can't set each other off.
  const fetchComments = useCallback(async ({ announce = false }: { announce?: boolean } = {}) => {
    if (!targetKey) return;

    const requested = ++version.current;
    latestFetch.current = requested;
    inFlight.current = requested;
    const controller = new AbortController();
    fetchAbort.current = controller;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, FETCH_TIMEOUT_MS);
    setLoading(true);
    try {
      const response = await fetch(`/api/comments?${paramName}=${targetKey}${shareParam}`, { signal: controller.signal });
      const data = await response.json();
      if (response.ok && requested === latestFetch.current) {
        if (pendingChanges.current > 0) {
          droppedResponse.current = true;
        } else if (requested === version.current) {
          const next: ArtifactComment[] = data.comments || [];
          const changed = fetchedTarget.current === targetKey && visibleState(next) !== visibleState(shown.current);
          setComments(next);
          if (announce && changed) announceChange();
        } else {
          // An own change settled while this was in flight, and checked for a
          // dropped response before this one landed. Fetch again, or what it
          // held is lost to an instance that doesn't poll.
          void fetchRef.current({ announce });
        }
        fetchedTarget.current = targetKey;
      }
    } catch (err) {
      // Aborted for a target switch or unmount, or a superseded fetch timed
      // out: nothing waits for it.
      if (controller.signal.aborted && (!timedOut || requested !== latestFetch.current)) return;
      console.error('Failed to fetch comments:', timedOut ? `no response in ${FETCH_TIMEOUT_MS} ms` : err);
    } finally {
      clearTimeout(timeout);
      // A newer fetch (such as the refetch above) is still loading.
      if (inFlight.current === requested) {
        inFlight.current = null;
        setLoading(false);
      }
    }
  }, [targetKey, paramName, shareParam, announceChange]);

  useEffect(() => () => fetchAbort.current?.abort(), [targetKey]);

  // The target shown now and its fetch: a change outlives the render it
  // started in, and the target may switch before it settles.
  const targetRef = useRef(targetKey);
  const fetchRef = useRef(fetchComments);
  useEffect(() => {
    targetRef.current = targetKey;
    fetchRef.current = fetchComments;
  }, [targetKey, fetchComments]);

  /** Runs a mutation, then applies the optimistic update it returns. */
  const ownChange = useCallback(async (mutate: () => Promise<(prev: ArtifactComment[]) => ArtifactComment[]>) => {
    pendingChanges.current++;
    try {
      const update = await mutate();
      // After a switch the update belongs to a list no longer shown.
      if (targetKey === targetRef.current) {
        version.current++;
        setComments(update);
      }
      announceChange();
    } finally {
      pendingChanges.current--;
      // The optimistic update only patches the list shown. Refetch when that
      // list missed a dropped response, which may hold someone else's change
      // to announce, or isn't this target's yet (its first fetch is still in
      // flight and predates this change, so it is dropped). After a switch the
      // list shown is the old target's, so a difference isn't a change.
      if (pendingChanges.current === 0 && (droppedResponse.current || fetchedTarget.current !== targetRef.current)) {
        droppedResponse.current = false;
        void fetchRef.current({ announce: targetKey === targetRef.current });
      }
    }
  }, [announceChange, targetKey]);

  useEffect(() => {
    fetchComments();
  }, [fetchComments]);

  useEffect(() => {
    if (!targetKey) return;
    const onChanged = (event: Event) => {
      const { detail } = event as CustomEvent<CommentsChangedDetail>;
      if (detail.targetKey === targetKey && detail.source !== instanceId) void fetchComments();
    };
    window.addEventListener(COMMENTS_CHANGED, onChanged);
    return () => window.removeEventListener(COMMENTS_CHANGED, onChanged);
  }, [targetKey, instanceId, fetchComments]);

  // Poll for changes only when explicitly enabled
  useEffect(() => {
    if (!targetKey || !poll) return;

    pollRef.current = setInterval(() => {
      if (inFlight.current === null) void fetchComments({ announce: true });
    }, POLL_INTERVAL_MS);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [targetKey, fetchComments, poll]);

  const addComment = useCallback(async (content: string) => {
    if (!targetKey) return;

    const body: Record<string, string> = { content };
    if (target.artifactId) body.artifactId = target.artifactId;
    if (target.messageId) body.messageId = target.messageId;
    if (shareId) body.shareId = shareId;

    await ownChange(async () => {
      const response = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to add comment');
      }

      const data = await response.json();
      // Optimistic: add to top-level
      return prev => [...prev, { ...data.comment, replies: [] }];
    });
  }, [targetKey, target.artifactId, target.messageId, shareId, ownChange]);

  const addReply = useCallback(async (parentId: string, content: string) => {
    if (!targetKey) return;

    const body: Record<string, string> = { content, parentId };
    if (target.artifactId) body.artifactId = target.artifactId;
    if (target.messageId) body.messageId = target.messageId;
    if (shareId) body.shareId = shareId;

    await ownChange(async () => {
      const response = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to add reply');
      }

      const data = await response.json();
      // Optimistic: nest under parent
      return prev =>
        prev.map(c =>
          c.id === parentId
            ? { ...c, replies: [...(c.replies || []), data.comment] }
            : c
        );
    });
  }, [targetKey, target.artifactId, target.messageId, shareId, ownChange]);

  const editComment = useCallback((commentId: string, content: string) => ownChange(async () => {
    const response = await fetch('/api/comments', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commentId, content, ...(shareId && { shareId }) }),
    });

    if (!response.ok) {
      const data = await response.json();
      throw new Error(data.error || 'Failed to edit comment');
    }

    // Optimistic update
    return prev =>
      prev.map(c => {
        if (c.id === commentId) return { ...c, content };
        if (c.replies) {
          return {
            ...c,
            replies: c.replies.map(r =>
              r.id === commentId ? { ...r, content } : r
            ),
          };
        }
        return c;
      });
  }), [shareId, ownChange]);

  const deleteComment = useCallback((commentId: string) => ownChange(async () => {
    const response = await fetch(`/api/comments?id=${commentId}${shareParam}`, {
      method: 'DELETE',
    });

    if (!response.ok) {
      const data = await response.json();
      throw new Error(data.error || 'Failed to delete comment');
    }

    // Optimistic removal
    return prev =>
      prev
        .filter(c => c.id !== commentId)
        .map(c => ({
          ...c,
          replies: (c.replies || []).filter(r => r.id !== commentId),
        }));
  }), [shareParam, ownChange]);

  const setResolved = useCallback((commentId: string, resolved: boolean) => ownChange(async () => {
    const response = await fetch(`/api/comments/${commentId}/resolve`, {
      method: resolved ? 'POST' : 'DELETE',
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || (resolved ? 'Failed to resolve thread' : 'Failed to reopen thread'));
    }

    const { resolved_at, resolved_by, resolved_by_email } = data.comment as ArtifactComment;
    return prev =>
      prev.map(c => (c.id === commentId ? { ...c, resolved_at, resolved_by, resolved_by_email } : c));
  }), [ownChange]);

  const resolveComment = useCallback((commentId: string) => setResolved(commentId, true), [setResolved]);
  const reopenComment = useCallback((commentId: string) => setResolved(commentId, false), [setResolved]);

  return {
    comments,
    loading,
    addComment,
    addReply,
    editComment,
    deleteComment,
    resolveComment,
    reopenComment,
  };
}
