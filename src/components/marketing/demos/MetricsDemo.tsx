'use client';

import { AlertTriangle } from 'lucide-react';
import { AssistantMessage, Steps, UserMessage } from '../app-replica';
import { DemoWindow, MONO, Reveal, Typed, WIDE, useTimeline, type Focus } from '../demo-kit';
import { cn } from '@/lib/utils';

const QUESTION = 'How many US households fit our ICP?';

// question, answers, generic guesses, your definitions, verdict
const DURATIONS = [1800, 1500, 2800, 3000, 4000];

const FOCUS: Focus[] = [WIDE, WIDE, { x: 0, y: 8, w: 50, h: 76 }, { x: 50, y: 8, w: 50, h: 76 }, WIDE];

const GUESSES = [
  'Counted every household earning $100K or more',
  'Ignored remote work, the heart of your ICP',
  'Kept rural counties and small metros in',
  'Added people and households into one total',
];

const RULES = [
  'ICP: $100K+ income and a remote worker, from semantic.yaml',
  'Metros of 1M+ people only: required filter',
  'Households, not people: one plan per household, knowledge.md',
  'Answered from the trusted table cube_icp_by_metro',
];

export function MetricsDemo() {
  const { ref, step, cycle, started } = useTimeline(DURATIONS);

  return (
    <DemoWindow
      timelineRef={ref}
      url="same question, same warehouse, two answers"
      width={1120}
      height={600}
      focus={FOCUS[step]}
      label="The same ICP question answered twice: a general AI chat app counts every high-income household and says 43.1 million; query.new applies the startup's own ICP definition and says 5.9 million."
    >
      <div className="grid size-full grid-cols-2 gap-3 bg-muted p-3">
        <div className="flex h-[490px] flex-col rounded-lg border border-zinc-200 bg-white p-5 font-[family-name:ui-sans-serif,system-ui]">
          <span className={cn('mb-4 text-[11px] uppercase tracking-wider text-zinc-400', MONO)}>A general-purpose AI chat</span>
          <div className="mb-4 min-h-9 self-end rounded-2xl bg-zinc-100 px-4 py-2 text-sm">
            <Typed key={`a${cycle}`} text={QUESTION} active={started} cps={30} />
          </div>
          <Reveal show={step >= 1}>
            <p className="text-2xl font-semibold tracking-tight text-zinc-400 line-through decoration-rose-400/70 decoration-2">43.1M</p>
            <p className="text-sm text-zinc-500">US households earning $100K or more.</p>
          </Reveal>
          <div className="mt-4 space-y-2">
            {GUESSES.map((guess, i) => (
              <Reveal key={guess} show={step >= 2} delay={i * 300}>
                <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  {guess}
                </div>
              </Reveal>
            ))}
          </div>
        </div>

        <div className="flex h-[490px] flex-col overflow-hidden rounded-lg border border-input bg-background">
          <span className={cn('px-5 pt-5 text-[11px] font-semibold uppercase tracking-wider', MONO)}>query.new</span>
          <UserMessage initials="MC">
            <Typed key={`b${cycle}`} text={QUESTION} active={started} cps={30} />
          </UserMessage>
          {step >= 1 && (
            <div className="-mt-4 animate-in fade-in">
              <AssistantMessage
                steps={<Steps headline="Applied 4 of your definitions" rows={RULES} open={step >= 3} shown={RULES.length} />}
              >
                <p className="my-1.5 leading-relaxed">
                  <strong>5.9M households</strong>, an estimate: the public ACS tables don&apos;t cross income with remote work, so each metro&apos;s
                  remote share is applied to its $100K+ households.
                </p>
              </AssistantMessage>
            </div>
          )}
        </div>

        <Reveal show={step >= 4} className="col-span-2 -mt-1">
          <div className="flex items-center justify-between rounded-lg bg-zinc-900 px-4 py-3 text-white">
            <span className="text-sm">A 37.2M-household gap between a plausible guess and your own definition.</span>
            <span className={cn('text-xs text-zinc-400', MONO)}>same warehouse, same question</span>
          </div>
        </Reveal>
      </div>
    </DemoWindow>
  );
}
