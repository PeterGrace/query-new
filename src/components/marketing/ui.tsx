import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Layout pieces for the marketing page. A fixed zinc palette rather than the
 * app's tokens, so an org's branding or a visitor's dark theme can't restyle it.
 */

export const MONO = 'font-[family-name:var(--font-geist-mono)]';

export function Section({ id, className, children }: { id?: string; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={cn('scroll-mt-16 border-t border-zinc-200 px-6 py-20 md:px-12 md:py-28', className)}>
      {children}
    </section>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className={cn('flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-500', MONO)}>
      <span className="size-1.5 shrink-0 bg-zinc-900" />
      {children}
    </p>
  );
}

export function Heading({
  as: Tag = 'h2',
  gradient = true,
  className,
  children,
}: {
  as?: 'h1' | 'h2' | 'h3';
  /** Off when the children paint their own gradients: a clipped background also shows through descendants' text. */
  gradient?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag
      className={cn(
        'text-balance font-semibold tracking-[-0.035em]',
        gradient && 'bg-gradient-to-b from-zinc-950 via-zinc-800 to-zinc-500 bg-clip-text text-transparent',
        Tag === 'h1' && 'text-[44px] leading-[1.02] sm:text-6xl md:text-[80px]',
        Tag === 'h2' && 'text-[34px] leading-[1.08] md:text-5xl',
        Tag === 'h3' && 'text-[26px] leading-[1.15] md:text-[34px]',
        className,
      )}
    >
      {children}
    </Tag>
  );
}

export function Lede({ className, children }: { className?: string; children: ReactNode }) {
  return <p className={cn('max-w-2xl text-pretty text-[17px] leading-relaxed text-zinc-600 md:text-lg', className)}>{children}</p>;
}

export function CtaLink({ href, variant = 'primary', children }: { href: string; variant?: 'primary' | 'secondary'; children: ReactNode }) {
  return (
    <Link
      href={href}
      className={cn(
        'inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2',
        variant === 'primary' ? 'bg-zinc-950 text-white hover:bg-zinc-800' : 'border border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-50',
      )}
    >
      {children}
    </Link>
  );
}

export function Checklist({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-2.5 text-[15px] text-zinc-700">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3">
          <svg viewBox="0 0 16 16" className="mt-1 size-4 shrink-0 text-zinc-900" aria-hidden>
            <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Copy on one side, a demo on the other; `flip` puts the demo first on wide screens. */
export function Chapter({
  id,
  eyebrow,
  title,
  body,
  points,
  demo,
  flip = false,
}: {
  id?: string;
  eyebrow?: string;
  title: ReactNode;
  body: ReactNode;
  points?: ReactNode[];
  demo: ReactNode;
  flip?: boolean;
}) {
  return (
    <div id={id} className="grid scroll-mt-16 items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
      <div className={cn('space-y-5', flip && 'lg:order-2')}>
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <Heading as="h3">{title}</Heading>
        <p className="text-pretty text-[16px] leading-relaxed text-zinc-600">{body}</p>
        {points && <Checklist items={points} />}
      </div>
      <div className={cn(flip && 'lg:order-1')}>{demo}</div>
    </div>
  );
}

export function CodeBlock({ title, children }: { title: string; children: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-950 text-zinc-100">
      <div className={cn('border-b border-white/10 px-4 py-2 text-[11px] text-zinc-400', MONO)}>{title}</div>
      <pre className={cn('overflow-x-auto p-4 text-[12.5px] leading-relaxed', MONO)}>{children}</pre>
    </div>
  );
}
