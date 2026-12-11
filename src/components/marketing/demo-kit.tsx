'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { MONO } from './ui';

export { MONO };

/**
 * Building blocks for the marketing page's product demos: replicas of the app
 * that play like a screen recording (a timeline of steps, a camera that zooms
 * into the part that matters, a cursor). Coded rather than video so they stay
 * sharp at any zoom and need no seeded data or recorded assets.
 */

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export function usePrefersReducedMotion() {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
}

/**
 * Steps through `durations` (ms per step) while the element is on screen, and
 * loops. `cycle` counts loops, for keying anything that must restart (typing).
 * `started` turns true the first time the element is on screen and stays true,
 * so typing waits for the visitor without blanking when it scrolls partly away.
 * Under reduced motion it holds on the last step, the finished state.
 */
export function useTimeline(durations: number[]) {
  const ref = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [started, setStarted] = useState(false);
  const [position, setPosition] = useState({ step: 0, cycle: 0 });
  const reduced = usePrefersReducedMotion();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setInView(entry.isIntersecting);
        if (entry.isIntersecting) setStarted(true);
      },
      { threshold: 0.35 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const playing = inView && !reduced;
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      setPosition(({ step, cycle }) =>
        step + 1 < durations.length ? { step: step + 1, cycle } : { step: 0, cycle: cycle + 1 },
      );
    }, durations[position.step]);
    return () => clearTimeout(timer);
  }, [playing, position, durations]);

  return {
    ref,
    step: reduced ? durations.length - 1 : position.step,
    cycle: position.cycle,
    started,
    reduced,
  };
}

/** Types `text` out once mounted with `active`; key it on the timeline's cycle to replay. */
export function Typed({ text, active, cps = 32, caret = true }: { text: string; active: boolean; cps?: number; caret?: boolean }) {
  const [count, setCount] = useState(0);
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    if (!active || reduced) return;
    const timer = setInterval(() => setCount((c) => (c >= text.length ? c : c + 1)), 1000 / cps);
    return () => clearInterval(timer);
  }, [active, reduced, text, cps]);
  const shown = reduced ? text : active ? text.slice(0, count) : '';
  const typing = active && !reduced && count < text.length;
  return (
    <span>
      {shown}
      {caret && typing && <span className="ml-px inline-block h-[1.1em] w-[2px] translate-y-[0.15em] bg-current animate-pulse" />}
    </span>
  );
}

/**
 * Renders children at a fixed design size and scales them to the container's
 * width, the way a screenshot scales, so a demo looks the same on any screen.
 */
function FitFrame({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setScale(entry.contentRect.width / width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [width]);
  return (
    <div ref={ref} className="relative w-full overflow-hidden" style={{ aspectRatio: `${width} / ${height}` }}>
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{ width, height, transform: `scale(${scale ?? 1})`, visibility: scale === null ? 'hidden' : 'visible' }}
      >
        {children}
      </div>
    </div>
  );
}

/** The region the camera frames, in % of the demo's width and height. */
export interface Focus {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const WIDE: Focus = { x: 0, y: 0, w: 100, h: 100 };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Scales the region to fill the frame (with a margin) and centers it, never panning past an edge. */
export function cameraTransform({ x, y, w, h }: Focus) {
  const fit = Math.min(100 / w, 100 / h);
  const scale = fit <= 1 ? 1 : fit * 0.92;
  const tx = clamp(50 - scale * (x + w / 2), 100 * (1 - scale), 0);
  const ty = clamp(50 - scale * (y + h / 2), 100 * (1 - scale), 0);
  return `translate(${tx}%, ${ty}%) scale(${scale})`;
}

export interface CursorState {
  /** Position in % of the demo's width and height. */
  x: number;
  y: number;
  hidden?: boolean;
}

function Cursor({ x, y, hidden }: CursorState) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute z-30 transition-[left,top,opacity] duration-700 ease-[cubic-bezier(.65,0,.35,1)]"
      style={{ left: `${x}%`, top: `${y}%`, opacity: hidden ? 0 : 1 }}
    >
      <svg width="18" height="22" viewBox="0 0 18 22" className="drop-shadow-[0_2px_3px_rgba(0,0,0,.25)]">
        <path d="M1 1l15 11.5-6.8 1.2L13 21l-3.2 1.2-3.7-7.4L1 19.6z" fill="#18181b" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

/**
 * A product window that plays a demo: macOS-style chrome with a URL, the
 * content at a fixed design size, and a camera that eases between focus
 * points, like a screen recording edited to zoom into each step.
 */
export function DemoWindow({
  url,
  width = 960,
  height = 600,
  focus = WIDE,
  cursor,
  label,
  className,
  timelineRef,
  children,
}: {
  url: string;
  width?: number;
  height?: number;
  focus?: Focus;
  cursor?: CursorState;
  /** Describes the demo for screen readers; the animation itself is hidden from them. */
  label: string;
  className?: string;
  timelineRef?: React.Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div
      ref={timelineRef}
      role="img"
      aria-label={label}
      className={cn(
        'overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,.04),0_12px_40px_-12px_rgba(0,0,0,.18)]',
        className,
      )}
    >
      <div className="flex h-9 items-center gap-2 border-b border-zinc-200 bg-zinc-50 px-3">
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="size-2.5 rounded-full bg-zinc-300" />
        <span className="mx-auto max-w-[60%] truncate rounded-md border border-zinc-200 bg-white px-3 py-0.5 text-[11px] text-zinc-500">
          {url}
        </span>
        <span className="w-[42px]" />
      </div>
      <FitFrame width={width} height={height}>
        {/* inert: the replicas use the app's real buttons and inputs, which must not take focus or clicks here. */}
        <div aria-hidden inert className="relative size-full overflow-hidden bg-background text-foreground">
          <div
            className="relative size-full transition-transform duration-1000 ease-[cubic-bezier(.65,0,.35,1)] will-change-transform"
            style={{ transformOrigin: '0 0', transform: cameraTransform(focus) }}
          >
            {children}
            {cursor && <Cursor {...cursor} />}
          </div>
        </div>
      </FitFrame>
    </div>
  );
}

/** Fades and lifts children in when `show` turns true; keeps their space either way. */
export function Reveal({ show, className, children, delay = 0 }: { show: boolean; className?: string; children: ReactNode; delay?: number }) {
  return (
    <div
      className={cn('transition-[opacity,transform] duration-500 ease-out', show ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0', className)}
      style={{ transitionDelay: show ? `${delay}ms` : '0ms' }}
    >
      {children}
    </div>
  );
}
