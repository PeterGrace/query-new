// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ChatMessage } from '@/types';
import { useAnswerNavigation } from './useAnswerNavigation';
import { useAutoScroll } from './useAutoScroll';

/**
 * A pane 600px tall (so a reading line 160px down) over three answers at 0,
 * 1000 and 2000px, each with sections 300 and 600px into it, and a prompt at
 * 900px before the second. jsdom lays nothing out, so every top is its offset
 * less the pane's scrollTop, and scrollTo moves scrollTop at once.
 */
function pane() {
  const el = document.createElement('div');
  const place = (node: HTMLElement, offset: number) => {
    node.getBoundingClientRect = () => ({ top: offset - el.scrollTop, bottom: offset - el.scrollTop + 100 }) as DOMRect;
  };
  [0, 1000, 2000].forEach((offset, i) => {
    if (i === 1) {
      const prompt = document.createElement('div');
      prompt.dataset.message = '';
      place(prompt, 900);
      el.appendChild(prompt);
    }
    const answer = document.createElement('div');
    answer.dataset.message = '';
    answer.dataset.answer = String(i + 1);
    place(answer, offset);
    [300, 600].forEach((into) => {
      const h2 = document.createElement('h2');
      h2.setAttribute('data-answer-section', '');
      place(h2, offset + into);
      answer.appendChild(h2);
    });
    el.appendChild(answer);
  });
  Object.defineProperties(el, { clientHeight: { value: 600 }, scrollHeight: { value: 2700 } });
  el.getBoundingClientRect = () => ({ top: 0, bottom: 600 }) as DOMRect;
  el.scrollTo = ((opts: ScrollToOptions) => { el.scrollTop = opts.top ?? 0; }) as typeof el.scrollTo;
  document.body.appendChild(el);
  return el;
}

async function scrollTo(el: HTMLElement, top: number) {
  await act(async () => {
    el.scrollTop = top;
    el.dispatchEvent(new Event('scroll'));
    await new Promise((r) => requestAnimationFrame(() => r(null)));
  });
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('useAnswerNavigation', () => {
  it('follows the answer and section whose title has come up to the reading line', async () => {
    const el = pane();
    const { result } = renderHook(() => useAnswerNavigation({ current: el }, 0));

    await scrollTo(el, 0);
    expect(result.current.position).toMatchObject({ scrollable: true, atBottom: false, answer: 1, section: null });

    await scrollTo(el, 200); // answer 1's first section is 100px down
    expect(result.current.position).toMatchObject({ answer: 1, section: 0 });

    await scrollTo(el, 900); // answer 2's top is 100px down, its sections below the line
    expect(result.current.position).toMatchObject({ answer: 2, section: null });

    await scrollTo(el, 1650);
    expect(result.current.position).toMatchObject({ answer: 2, section: 1 });
  });

  it('takes the last answer and the last section in view at the bottom', async () => {
    const el = pane();
    const { result } = renderHook(() => useAnswerNavigation({ current: el }, 0));
    await scrollTo(el, 2100); // answer 3 at -100, its sections at 200 and 500: neither at the line
    expect(result.current.position).toMatchObject({ atBottom: true, answer: 3, section: 1 });
  });

  it('steps one message at a time, prompts included, and says which way it can go', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const el = pane();
    const { result } = renderHook(() => useAnswerNavigation({ current: el }, 0));

    await scrollTo(el, 0);
    expect(result.current.position).toMatchObject({ atTop: true, hasPrev: false, hasNext: true });

    act(() => result.current.jumpNext());
    expect(el.scrollTop).toBe(900 - 16); // the prompt before answer 2
    act(() => result.current.jumpNext());
    expect(el.scrollTop).toBe(1000 - 16);

    await scrollTo(el, 1300); // partway into answer 2
    act(() => result.current.jumpPrev());
    expect(el.scrollTop).toBe(1000 - 16); // its own start first
    act(() => result.current.jumpPrev());
    expect(el.scrollTop).toBe(900 - 16);

    await scrollTo(el, el.scrollTop);
    expect(result.current.position).toMatchObject({ atTop: false, hasPrev: true, hasNext: true });
    act(() => result.current.jumpTop());
    expect(el.scrollTop).toBe(0);
  });

  it('has nothing further down once the last message is in place', async () => {
    const el = pane();
    const { result } = renderHook(() => useAnswerNavigation({ current: el }, 0));
    await scrollTo(el, 2000 - 16);
    expect(result.current.position).toMatchObject({ hasNext: false, hasPrev: true });
  });

  it('scrolls an answer, or one of its sections, to just below the top', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const el = pane();
    const { result } = renderHook(() => useAnswerNavigation({ current: el }, 0));

    act(() => result.current.goTo(2));
    expect(el.scrollTop).toBe(1000 - 16);
    act(() => result.current.goTo(3, 1));
    expect(el.scrollTop).toBe(2600 - 16);
    act(() => result.current.goTo(9));
    expect(el.scrollTop).toBe(2600 - 16);
  });

  /** Answer 2's second section moved into a closed disclosure, inside another: drawn with an empty box while closed. */
  function collapseSection(el: HTMLElement) {
    const h2 = el.querySelectorAll<HTMLElement>('[data-answer="2"] [data-answer-section]')[1];
    const outer = document.createElement('details');
    const inner = document.createElement('details');
    outer.appendChild(inner);
    h2.replaceWith(outer);
    inner.appendChild(h2);
    const placed = h2.getBoundingClientRect;
    h2.getBoundingClientRect = () => (outer.open && inner.open ? placed() : ({ top: 0, bottom: 0 }) as DOMRect);
    return { outer, inner };
  }

  it('opens the disclosures around a section before jumping to it', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const el = pane();
    const { outer, inner } = collapseSection(el);
    const { result } = renderHook(() => useAnswerNavigation({ current: el }, 0));

    act(() => result.current.goTo(2, 1));
    expect([outer.open, inner.open]).toEqual([true, true]);
    expect(el.scrollTop).toBe(1600 - 16);
  });

  it('keeps a smooth jump into a closed disclosure when the reader was following at the bottom', () => {
    // Browser frame order: a smooth scrollTo moves nothing until its animation
    // ticks, so no scroll event turns following off before layout grows the
    // list (the disclosure opened) and ResizeObserver reports it. An instant
    // scrollTo moves at once and cancels the animation.
    const observers: ResizeObserverCallback[] = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) { observers.push(cb); }
      observe() {}
      disconnect() {}
    });
    const el = pane();
    collapseSection(el);
    let animating: number | null = null;
    const max = () => el.scrollHeight - el.clientHeight;
    el.scrollTo = ((opts: ScrollToOptions) => {
      const top = Math.min(opts.top ?? 0, max());
      if (opts.behavior === 'smooth') { animating = top; return; }
      animating = null;
      el.scrollTop = top;
      el.dispatchEvent(new Event('scroll'));
    }) as typeof el.scrollTo;
    const ref = { current: el as HTMLDivElement };
    const messages = [{ id: '1', role: 'assistant', content: '' }] as ChatMessage[];
    const { result } = renderHook(() => {
      const { stopFollowing } = useAutoScroll(ref, messages);
      return useAnswerNavigation(ref, messages.length, stopFollowing);
    });
    expect(el.scrollTop).toBe(max()); // following, at the bottom

    act(() => result.current.goTo(2, 1));
    act(() => {
      observers.forEach((cb) => cb([], {} as ResizeObserver)); // the opened disclosure grew the list
      if (animating !== null) { el.scrollTop = animating; el.dispatchEvent(new Event('scroll')); }
    });
    expect(el.scrollTop).toBe(1600 - 16);
  });

  it('does not read a section hidden in a closed disclosure, and keeps the count of the ones after it', async () => {
    const el = pane();
    const answer2 = el.querySelector('[data-answer="2"]')!;
    const third = document.createElement('h2');
    third.setAttribute('data-answer-section', '');
    third.getBoundingClientRect = () => ({ top: 1800 - el.scrollTop, bottom: 1900 - el.scrollTop }) as DOMRect;
    answer2.appendChild(third);
    collapseSection(el);
    const { result } = renderHook(() => useAnswerNavigation({ current: el }, 0));

    await scrollTo(el, 1250); // answer 2's first section is 50px down; the hidden one would read as reached
    expect(result.current.position).toMatchObject({ answer: 2, section: 0 });
    await scrollTo(el, 1750); // the section after the hidden one comes up: still its own index
    expect(result.current.position).toMatchObject({ answer: 2, section: 2 });
  });
});
