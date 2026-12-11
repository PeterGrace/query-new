'use client';

import { useEffect, useRef, useState } from 'react';
import { InputArea } from '@/components/chat/InputArea';
import { useAuth } from '@/hooks/useAuth';
import { buildGreeting, type Greeting } from '@/lib/greeting';
import { cn } from '@/lib/utils';
import type { SourcesValue } from '@/components/chat/SourcesPicker';
import { ImageAttachment, FileAttachment } from '@/types';

interface LandingSearchBoxProps {
  onSend: (
    message: string,
    images?: ImageAttachment[],
    files?: FileAttachment[],
    sendOptions?: { notifyOnComplete?: boolean },
  ) => void;
  isLoading: boolean;
  disabled?: boolean;
  /** The composer's text as it is typed. */
  onInputChange?: (text: string) => void;
  /** The stuck composer's height as it changes, for what sticks under it. */
  onComposerResize?: (height: number) => void;
  /** The composer's Sources picker (see InputArea). */
  sources?: SourcesValue;
}

/**
 * The greeting and the composer. The composer sticks to the top of the page's
 * scroll area once it reaches it, so it stays at hand while the dashboards
 * below scroll by; there the greeting is gone and a fade eases the content
 * under it instead of a hard edge. Rendered as siblings rather than wrapped,
 * since sticky only holds within its parent: the page's whole scroll column.
 */
export function LandingSearchBox({ onSend, isLoading, disabled, onInputChange, onComposerResize, sources }: LandingSearchBoxProps) {
  const { user } = useAuth();
  const email = user?.email;
  const sentinelRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);

  // Picked once per mount so the random message variant stays put while the
  // page is open (the time refresh below shouldn't make it flicker), but
  // differs from one visit to the next.
  const [seed] = useState(() => Math.floor(Math.random() * 1_000_000));

  // Compute the greeting on the client so it reflects the user's local clock.
  // Starts null to keep the server-rendered markup stable (no hydration skew),
  // then fills in after mount and refreshes as the time of day rolls over.
  const [greeting, setGreeting] = useState<Greeting | null>(null);

  useEffect(() => {
    const update = () => setGreeting(buildGreeting({ email, now: new Date(), seed }));
    update();
    const interval = setInterval(update, 60_000);
    return () => clearInterval(interval);
  }, [email, seed]);

  // The line just above the composer leaves the scroll area's top edge
  // exactly when the composer starts sticking.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    // Measured against the page's scroll column, not the viewport: on a phone
    // the app header sits above the column, so the sentinel never reaches the
    // viewport's top edge.
    let root = sentinel.parentElement;
    while (root && !/(auto|scroll)/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setStuck(!entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0) + 1);
      },
      { root },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  // The composer grows with a long draft and its padding changes when it
  // sticks, so it's measured rather than assumed.
  useEffect(() => {
    const composer = composerRef.current;
    if (!composer || !onComposerResize) return;
    const observer = new ResizeObserver(() => onComposerResize(composer.offsetHeight));
    // The border box: sticking changes only the padding, which the default
    // content box leaves out.
    observer.observe(composer, { box: 'border-box' });
    return () => observer.disconnect();
  }, [onComposerResize]);

  return (
    <>
      {/* min-height reserves space so the input doesn't jump when the greeting
          fills in. Centred over the composer, on the Explore column. */}
      <div className="w-full px-6">
        <h1 className="mx-auto max-w-5xl min-h-[46px] text-center text-[40px] leading-[1.15] font-bold tracking-[-0.035em]">
          {greeting?.title ?? ' '}
        </h1>
      </div>
      <div ref={sentinelRef} aria-hidden className="h-px w-full" />
      <div
        ref={composerRef}
        data-stuck={stuck || undefined}
        className={cn(
          'sticky top-0 z-20 w-full bg-background pt-2 transition-[padding] duration-300 ease-out motion-reduce:transition-none',
          // The fade under the stuck composer, in place of a border or shadow.
          'after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-10 after:bg-linear-to-b after:from-background after:to-transparent after:opacity-0 after:transition-opacity after:duration-300 after:ease-out',
          'data-stuck:pt-3 data-stuck:after:opacity-100',
        )}
      >
        {/* As wide as the Explore column below (its `px-6` and `max-w-5xl`):
            this padding plus InputArea's own comes to 24px at every width. */}
        <div className="w-full px-3 sm:px-2">
          <InputArea
            onSend={onSend}
            isLoading={isLoading}
            disabled={disabled}
            placeholder="Ask a question about your data..."
            onInputChange={onInputChange}
            variant="landing"
            sources={sources}
          />
        </div>
      </div>
    </>
  );
}
