'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PaperDetail } from '@/lib/paper/types';

const TITLE_SAVE_DELAY_MS = 600;

/** 'saving': typed, waiting out the pause or in flight. 'failed': refused or lost; kept as the draft until saved. */
export type TitleSaveStatus = 'saved' | 'saving' | 'failed';

/** A rename refused because another tab or person renamed first is sent again over theirs, this many times. */
const CONFLICT_RETRIES = 2;

/**
 * The title, saved after a pause in typing. Independent of the document's
 * sync, so it reports its own status; leaving the page sends a waiting (or
 * refused) title at once, with keepalive so it outlives the page.
 *
 * One PATCH at a time: a title typed while one is out is sent when it's
 * answered. Each PATCH may only replace the titles this tab knows are, or
 * are about to be, stored (`if_title_in`), so when leaving the page has to
 * send the latest beside one still out, the older one landing last is
 * refused rather than overwriting it.
 */
export function usePaperTitle(paperId: string, storedTitle: string | null, onSaved: (paper: PaperDetail) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<TitleSaveStatus>('saved');
  /** The title not yet stored; null once it is. */
  const unsaved = useRef<string | null>(null);
  const failed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The stored title, as far as this tab knows (the page's, then each answer's). */
  const known = useRef(storedTitle);
  useEffect(() => {
    known.current = storedTitle;
  }, [storedTitle]);
  /** Titles sent and not answered yet. */
  const inFlight = useRef<string[]>([]);
  /** Typed while one was out: sent once it's answered. */
  const queued = useRef<string | null>(null);
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);
  const saveRef = useRef<(title: string, now?: boolean) => Promise<void>>(async () => {});

  const save = useCallback(
    async (title: string, now = false) => {
      failed.current = false;
      setStatus('saving');
      if (inFlight.current.length > 0 && !now) {
        queued.current = title;
        return;
      }
      let saved: PaperDetail | null = null;
      for (let attempt = 0; attempt <= CONFLICT_RETRIES && !saved; attempt++) {
        const ifTitleIn = [...new Set([...(known.current !== null ? [known.current] : []), ...inFlight.current])];
        inFlight.current.push(title);
        let res: Response | null = null;
        try {
          res = await fetch(`/api/papers/${paperId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, ...(ifTitleIn.length > 0 && { if_title_in: ifTitleIn }) }),
            keepalive: true,
          });
        } catch {
          // Offline: failed, below.
        } finally {
          inFlight.current.splice(inFlight.current.indexOf(title), 1);
        }
        if (res?.ok) {
          saved = (await res.json()) as PaperDetail;
          known.current = saved.title;
        } else if (res?.status === 409) {
          // Renamed elsewhere meanwhile: this one is newer, so it goes over
          // that, unless this tab has typed another since (then this one is old).
          const current = ((await res.json().catch(() => null)) as { title?: unknown } | null)?.title;
          if (typeof current !== 'string') break;
          known.current = current;
          if (unsaved.current !== title) break;
        } else {
          break;
        }
      }
      const next = queued.current;
      queued.current = null;
      if (next !== null && next !== title) {
        void saveRef.current(next);
        return;
      }
      // Typed again meanwhile: that title's own save reports.
      if (unsaved.current !== title || timer.current) return;
      if (!saved) {
        failed.current = true;
        setStatus('failed');
        return;
      }
      unsaved.current = null;
      onSavedRef.current(saved);
      setDraft(null);
      setStatus('saved');
    },
    [paperId],
  );
  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  const setTitle = useCallback(
    (title: string) => {
      unsaved.current = title;
      setDraft(title);
      setStatus('saving');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void save(title);
      }, TITLE_SAVE_DELAY_MS);
    },
    [save],
  );

  const retry = useCallback(() => {
    if (unsaved.current === null) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    void save(unsaved.current);
  }, [save]);

  // Leaving (tab closed, another page): a title still waiting, refused, or
  // queued behind one in flight goes now, beside it. One in flight is keepalive already.
  const flush = useCallback(() => {
    if (unsaved.current === null || !(timer.current || failed.current || queued.current !== null)) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    queued.current = null;
    void save(unsaved.current, true);
  }, [save]);
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  return { draft, status, setTitle, retry };
}
