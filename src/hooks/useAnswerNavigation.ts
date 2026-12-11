'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** Where a jump leaves its target's top, below the pane's top. */
const LANDING = 16;
/** Starts further down than a jump would leave it: still ahead, not the one just landed on. */
const isAhead = (top: number) => top > LANDING + 4;
/** Starts above the pane's top: behind the reader. */
const isBehind = (top: number) => top < -4;
/** How far down the pane a title must come to count as being read. */
const READING_LINE_MAX = 160;

export interface ConversationPosition {
  /** The conversation is taller than its pane. */
  scrollable: boolean;
  atTop: boolean;
  atBottom: boolean;
  /** A message starts above the top of the pane. */
  hasPrev: boolean;
  /** A message starts below where a jump would leave the current one. */
  hasNext: boolean;
  /** The answer being read (its number, 1, 2, 3…); null while there is none. */
  answer: number | null;
  /** Which of that answer's sections is being read; null while its opening is. */
  section: number | null;
}

const IDLE: ConversationPosition = { scrollable: false, atTop: true, atBottom: true, hasPrev: false, hasNext: false, answer: null, section: null };

/** Where the messages' own markup marks them (MessageBubble): every message, the answers, and their `## ` sections. */
const MESSAGE = '[data-message]';
const ANSWER = '[data-answer]';
const SECTION = '[data-answer-section]';

function samePosition(a: ConversationPosition, b: ConversationPosition): boolean {
  return (Object.keys(a) as (keyof ConversationPosition)[]).every((key) => a[key] === b[key]);
}

function smooth(): ScrollBehavior {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

const topOf = (el: HTMLElement, node: Element) => node.getBoundingClientRect().top - el.getBoundingClientRect().top;

/**
 * Where the reader is in the conversation, and the moves through it.
 *
 * For the table of contents: the answer and section whose title has come up
 * to the reading line (a third of the pane, at most 160px down). At the
 * bottom, where the last titles may never reach that line, it is the last
 * answer and the last of its sections in view. `goTo` scrolls an answer, or
 * one of its sections, to the top.
 *
 * For the jumps: to the top, and to the previous or next message (a prompt or
 * an answer), and whether each can move. Jumping to the bottom is
 * useAutoScroll's, which also re-engages following a streaming answer.
 * `stopFollowing` (useAutoScroll's) is called before `goTo` opens anything.
 */
export function useAnswerNavigation(scrollRef: RefObject<HTMLElement | null>, contentKey: unknown, stopFollowing?: () => void) {
  const [position, setPosition] = useState<ConversationPosition>(IDLE);
  const positionRef = useRef(position);

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const atBottom = scrollHeight - scrollTop - clientHeight <= 2;
    const line = Math.min(clientHeight / 3, READING_LINE_MAX);
    // At the bottom the reader has reached whatever is in view.
    const reached = (node: Element) => topOf(el, node) <= (atBottom ? clientHeight : line);

    const messageTops = [...el.querySelectorAll(MESSAGE)].map((m) => topOf(el, m));
    const answers = [...el.querySelectorAll<HTMLElement>(ANSWER)];
    // Before the first answer comes up, the reader is at its question: that's answer 1.
    const current = answers.findLast(reached) ?? answers[0];
    const sections = current ? [...current.querySelectorAll(SECTION)] : [];
    // A section in a closed disclosure isn't drawn (its box is empty, so it
    // would read as passed); it keeps its index, as the contents count it.
    const section = sections.findLastIndex((node) => !node.closest('details:not([open])') && reached(node));

    const next: ConversationPosition = {
      scrollable: scrollHeight > clientHeight + 2,
      atTop: scrollTop <= 1,
      atBottom,
      hasPrev: messageTops.some(isBehind),
      hasNext: messageTops.some(isAhead),
      answer: current ? Number(current.dataset.answer) : null,
      section: section >= 0 ? section : null,
    };
    if (!samePosition(next, positionRef.current)) {
      positionRef.current = next;
      setPosition(next);
    }
  }, [scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    schedule();
    el.addEventListener('scroll', schedule, { passive: true });
    // Streaming text, charts drawing and the window resizing move the answers;
    // `contentKey` (the message count) re-subscribes when the list's child may change.
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      el.removeEventListener('scroll', schedule);
      observer?.disconnect();
    };
  }, [scrollRef, measure, contentKey]);

  const scrollToNode = useCallback((node: Element) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollTop + topOf(el, node) - LANDING, behavior: smooth() });
  }, [scrollRef]);

  /**
   * Scrolls an answer to the top of the pane, or one of its sections when
   * given, opening the disclosures it is in: the contents list every section,
   * and the one chosen should be there to read.
   */
  const goTo = useCallback((answer: number, section?: number) => {
    const node = scrollRef.current?.querySelector<HTMLElement>(`[data-answer="${answer}"]`);
    const target = section === undefined ? node : node?.querySelectorAll(SECTION)[section];
    if (!target) return;
    // Before the list grows: a smooth scroll sends no scroll event in time to turn following off.
    stopFollowing?.();
    for (let details = target.parentElement?.closest('details'); details; details = details.parentElement?.closest('details')) {
      details.open = true;
    }
    scrollToNode(target);
  }, [scrollRef, scrollToNode, stopFollowing]);

  const jumpTop = useCallback(() => scrollRef.current?.scrollTo({ top: 0, behavior: smooth() }), [scrollRef]);
  /** To the start of the message above; partway into one, to its own start. */
  const jumpPrev = useCallback(() => {
    const el = scrollRef.current;
    const target = el && [...el.querySelectorAll(MESSAGE)].findLast((m) => isBehind(topOf(el, m)));
    if (target) scrollToNode(target);
  }, [scrollRef, scrollToNode]);
  /** To the start of the next message below. */
  const jumpNext = useCallback(() => {
    const el = scrollRef.current;
    const target = el && [...el.querySelectorAll(MESSAGE)].find((m) => isAhead(topOf(el, m)));
    if (target) scrollToNode(target);
  }, [scrollRef, scrollToNode]);

  return { position, goTo, jumpTop, jumpPrev, jumpNext };
}
