'use client';

import { ArrowUpRight, Loader2, Plug } from 'lucide-react';
import { DemoWindow, MONO, Reveal, Typed, WIDE, useTimeline, type Focus } from '../demo-kit';
import { cn } from '@/lib/utils';

const QUESTION = 'Build the market-size slide for our seed deck.';

// ask, tool call, result, follow-up
const DURATIONS = [2200, 2200, 3000, 2800];

const FOCUS: Focus[] = [WIDE, { x: 14, y: 24, w: 60, h: 24 }, { x: 14, y: 30, w: 72, h: 48 }, WIDE];

export function McpDemo() {
  const { ref, step, cycle, started } = useTimeline(DURATIONS);

  return (
    <DemoWindow
      timelineRef={ref}
      url="Your AI app, with query.new connected"
      width={800}
      height={500}
      focus={FOCUS[step]}
      label="In a general AI app, a founder asks for the market-size slide of their seed deck; the question is handed to query.new over MCP, which sizes the market from US Census data with the startup's ICP and links to the full report."
    >
      <div className="flex size-full bg-[#faf9f7]">
        <div className="w-[56px] shrink-0 border-r border-zinc-200 bg-[#f3f2ef]" />
        <div className="relative flex-1 px-10 py-6">
          <div className="ml-auto w-fit max-w-[440px] rounded-2xl bg-zinc-200/70 px-4 py-2.5 text-[13px]">
            <Typed key={cycle} text={QUESTION} active={started} cps={34} />
          </div>

          <Reveal show={step >= 1} className="mt-5">
            <p className="text-[13px] text-zinc-700">I&apos;ll ask your data agent, so the numbers use Nookly&apos;s ICP definition.</p>
            <div className="mt-3 flex w-fit items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-[12px]">
              <Plug className="size-3.5 text-zinc-500" />
              <span className={MONO}>query-new</span>
              <span className="text-zinc-300">/</span>
              <span className={MONO}>run_analysis</span>
              {step === 1 ? (
                <span className="ml-2 flex items-center gap-1 text-zinc-500"><Loader2 className="size-3 animate-spin" /> analyzing</span>
              ) : (
                <span className="ml-2 text-emerald-700">done in 21s</span>
              )}
            </div>
          </Reveal>

          <Reveal show={step >= 2} className="mt-3">
            <div className="max-w-[560px] rounded-lg border border-zinc-200 bg-white p-4 text-[13px] leading-relaxed">
              <p>
                <b>TAM $2.8B · SAM $1.7B · SOM $42M.</b> 5.9M US households fit the ICP; 3.6M of them are in the top 20 metros. SOM is 15%
                of the 580K ICP households in your five launch metros, at $40 a month. Source: ACS 2021 1-year, US Census Bureau.
              </p>
              <div className={cn('mt-3 flex items-center gap-1 text-[11.5px] text-sky-700', MONO)}>
                nookly.query.new/chat/seed-deck-market-size <ArrowUpRight className="size-3" />
              </div>
              <p className="mt-1 text-[11px] text-zinc-400">Full report with the SQL, charts and the plan it followed</p>
            </div>
          </Reveal>

          <Reveal show={step >= 3} className="mt-4">
            <p className="text-[13px] text-zinc-700">Want me to turn this into a slide with the TAM, SAM and SOM circles?</p>
          </Reveal>
        </div>
      </div>
    </DemoWindow>
  );
}
