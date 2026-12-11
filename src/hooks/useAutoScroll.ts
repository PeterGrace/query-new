'use client';

import { useEffect, useRef, useState, useCallback, RefObject } from 'react';
import { ChatMessage } from '@/types';

const BOTTOM_THRESHOLD = 50;

export function useAutoScroll(
  scrollContainerRef: RefObject<HTMLDivElement | null>,
  messages: ChatMessage[],
) {
  const isAutoScrolling = useRef(true);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const lastScrollTop = useRef(0);
  const rafId = useRef<number | null>(null);

  // Check if scroll position is near the bottom
  const checkIsAtBottom = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_THRESHOLD;
  }, [scrollContainerRef]);

  // Decide auto-scroll engagement from scroll *direction*, synchronously.
  // Content growth during streaming never fires a scroll event (scrollTop is
  // unchanged), so a scrollTop decrease is an unambiguous signal that the user
  // scrolled up — it cannot be caused by our own scrollTo or by new chunks.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const handleScroll = () => {
      const prev = lastScrollTop.current;
      const curr = el.scrollTop;
      lastScrollTop.current = curr;

      if (curr < prev - 1) {
        isAutoScrolling.current = false;
      } else if (el.scrollHeight - curr - el.clientHeight < BOTTOM_THRESHOLD) {
        isAutoScrolling.current = true;
      }

      if (rafId.current) cancelAnimationFrame(rafId.current);
      rafId.current = requestAnimationFrame(() => {
        setIsAtBottom(checkIsAtBottom());
      });
    };

    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', handleScroll);
      if (rafId.current) cancelAnimationFrame(rafId.current);
    };
  }, [scrollContainerRef, checkIsAtBottom]);

  // Auto-scroll when messages change (only if auto-scrolling is active)
  // Uses 'instant' because during streaming, messages update many times per second —
  // 'smooth' would queue competing animations and cause scroll-listener race conditions.
  useEffect(() => {
    if (!isAutoScrolling.current) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
  }, [messages, scrollContainerRef]);

  const hasMessages = messages.length > 0;
  // Content can also grow without a messages change (a card fetching its data
  // after mount), so follow size changes too while auto-scroll is engaged.
  useEffect(() => {
    const el = scrollContainerRef.current;
    const content = el?.firstElementChild;
    if (!el || !content || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (isAutoScrolling.current) el.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
    });
    observer.observe(content);
    return () => observer.disconnect();
    // The list replaces the empty state as its root once messages arrive.
  }, [scrollContainerRef, hasMessages]);

  // Programmatic scroll to bottom — re-engages auto-scroll
  const scrollToBottom = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    isAutoScrolling.current = true;
    setIsAtBottom(true);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? 'auto' : 'smooth' });
  }, [scrollContainerRef]);

  // A jump that grows the list on its way (opening a disclosure) must not be
  // pulled back down by the ResizeObserver before its first scroll event.
  const stopFollowing = useCallback(() => {
    isAutoScrolling.current = false;
  }, []);

  return { scrollToBottom, stopFollowing, isAtBottom };
}
