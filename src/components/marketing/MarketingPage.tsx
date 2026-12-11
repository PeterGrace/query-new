import Link from 'next/link';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { CollabDemo } from './demos/CollabDemo';
import { HeroDemo } from './demos/HeroDemo';
import { KnowledgeDemo } from './demos/KnowledgeDemo';
import { TamDemo } from './demos/TamDemo';
import { QueryLockup, QueryWordmark } from '@/components/brand/QueryLogo';
import { Chapter, CtaLink, Heading, Lede, MONO, Section } from './ui';
import { cn } from '@/lib/utils';

// Every claim below maps to a feature in the app; keep it that way. The eval
// story follows #559 (evals.yaml), #560 (Save as eval) and #561 (the in-app
// runner): evals run when the data team runs them, not on every question.

const SIGN_IN = '/login';

const NAV = [
  ['Accuracy', '#accuracy'],
  ['Customize', '#customize'],
  ['Context', '#context'],
  ['Collaboration', '#collaboration'],
];

const WORKS_WITH = ['Snowflake', 'BigQuery', 'dbt', 'Slack', 'Linear', 'Sentry', 'Front', 'Claude', 'Cursor', 'Any MCP client'];

const EVAL_FLOW = [
  ['01', 'Save a good answer as a test', 'One click captures the numbers and the SQL behind them.'],
  ['02', 'Rerun tests when anything changes', 'New definition or new model? See right away what broke. Expected values update with your live data.'],
  ['03', 'Everyone gets expert-level answers', 'One team sets the bar. The whole company benefits.'],
];

export function MarketingPage() {
  return (
    <div
      // Its own scroll container: the root layout fixes the app to the viewport height.
      // `light` restores the light tokens under a dark or vibe <html>.
      className="light flex-1 min-h-0 overflow-y-auto scroll-smooth bg-white text-zinc-950 antialiased [color-scheme:light]"
      style={{ fontFamily: 'var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif' }}
    >
      <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-white/80 backdrop-blur-md">
        <nav aria-label="Main" className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <Link href="/marketing" aria-label="query.new home"><QueryWordmark aria-hidden className="block h-5 w-auto text-zinc-950" /></Link>
          <div className="hidden items-center gap-6 text-[13px] text-zinc-600 md:flex">
            {NAV.map(([label, href]) => (
              <a key={href} href={href} className="transition-colors hover:text-zinc-950">{label}</a>
            ))}
          </div>
          <div className="flex items-center gap-4 text-[13px]">
            <Link href={SIGN_IN} className="text-zinc-600 hover:text-zinc-950">Sign in</Link>
            <Link href={SIGN_IN} className="rounded-full bg-zinc-950 px-3.5 py-1.5 font-medium text-white hover:bg-zinc-800">Get started</Link>
          </div>
        </nav>
      </header>

      <main className="mx-auto max-w-6xl border-x border-zinc-200">
        {/* Hero */}
        <section className="relative overflow-hidden px-6 pb-16 pt-20 md:px-12 md:pt-28">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 [background-image:linear-gradient(to_right,#f4f4f5_1px,transparent_1px),linear-gradient(to_bottom,#f4f4f5_1px,transparent_1px)] [background-size:48px_48px] [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_75%)]"
          />
          <div className="relative mx-auto max-w-3xl text-center">
            <Heading as="h1" className="pb-2">
              Ask your <br />
              data anything
            </Heading>
            <Lede className="mx-auto mt-6">Query.new is the data agent your whole company shares.</Lede>
            <div className="mt-8 flex justify-center">
              <CtaLink href={SIGN_IN}>Get started <ArrowRight className="size-4" /></CtaLink>
            </div>
          </div>
          <div className="relative mx-auto mt-16 max-w-5xl">
            <HeroDemo />
          </div>
        </section>

        <div className="border-t border-zinc-200 px-6 py-8 md:px-12">
          <p className={cn('mb-4 text-center text-[11px] uppercase tracking-[0.16em] text-zinc-400', MONO)}>Works with</p>
          <ul className="flex flex-wrap justify-center gap-x-8 gap-y-3 text-[15px] font-medium text-zinc-400">
            {WORKS_WITH.map((name) => <li key={name}>{name}</li>)}
          </ul>
        </div>

        {/* Accurate data */}
        <Section id="accuracy" className="bg-zinc-50/60">
          <div className="max-w-3xl space-y-5">
            <Heading>Let everyone analyze accurate data</Heading>
            <Lede>
              Query.new is built around your company’s data. Your data team writes eval cases and reruns them whenever something changes, so
              that everyone gets accurate, high-quality answers.
            </Lede>
          </div>
          <div className="mt-14">
            <TamDemo />
          </div>
        </Section>

        {/* Customize */}
        <Section id="customize">
          <div className="max-w-3xl space-y-5">
            <Heading>Customize your data agent</Heading>
            <Lede>Your data team can set up Query.new to do exactly what your company needs.</Lede>
          </div>
          <ol className="mt-14 grid gap-px overflow-hidden rounded-xl border border-zinc-200 bg-zinc-200 md:grid-cols-3">
            {EVAL_FLOW.map(([n, title, body]) => (
              <li key={n} className="bg-white p-6">
                <span className={cn('text-[12px] text-zinc-400', MONO)}>{n}</span>
                <p className="mt-3 text-lg font-semibold tracking-tight">{title}</p>
                <p className="mt-2 text-[14px] leading-relaxed text-zinc-600">{body}</p>
              </li>
            ))}
          </ol>
        </Section>

        {/* Company context */}
        <Section id="context">
          <Chapter
            title="Your company’s context, in three files"
            body={
              <>
                Define how your company works with three files: <code className={MONO}>org.yaml</code>,{' '}
                <code className={MONO}>semantic.yaml</code>, and <code className={MONO}>knowledge.md</code>. Query.new drafts these from your
                data warehouse and you can edit them anytime.
              </>
            }
            demo={<KnowledgeDemo />}
          />
        </Section>

        {/* Collaboration */}
        <Section id="collaboration">
          <Chapter
            title="Make analysis a team sport"
            body="Collaboration with every team member in one doc inside Query.new, so that analysis, conversations, and decisions stay in one place."
            demo={<CollabDemo />}
          />
        </Section>

        {/* Final CTA */}
        <section className="relative overflow-hidden border-t border-zinc-200 px-6 py-24 text-center md:py-32">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 [background-image:radial-gradient(#e4e4e7_1px,transparent_1px)] [background-size:20px_20px] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]"
          />
          <div className="relative mx-auto max-w-2xl space-y-6">
            <ShieldCheck className="mx-auto size-6 text-zinc-900" aria-hidden />
            <Heading>Give your team the power of data analysis today</Heading>
            <Lede className="mx-auto">Connect your warehouse to get started.</Lede>
            <div className="flex justify-center pt-2">
              <CtaLink href={SIGN_IN}>Get started <ArrowRight className="size-4" /></CtaLink>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-200">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-8 text-[13px] text-zinc-500">
          <QueryLockup className="block h-8 w-auto text-zinc-950" />
          <div className="flex gap-6">
            {NAV.map(([label, href]) => <a key={href} href={href} className="hover:text-zinc-950">{label}</a>)}
            <Link href={SIGN_IN} className="hover:text-zinc-950">Sign in</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
