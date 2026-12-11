'use client';

import { ChevronDown, Circle, CircleCheck, ListChecks, LoaderCircle, MessageSquare, Pencil } from 'lucide-react';
import { AssistantMessage, HeaderAction, Presence, ReplicaComposer, ReplicaHeader, ReplicaSidebar, Steps, UserMessage } from '../app-replica';
import { DemoWindow, WIDE, useTimeline, type CursorState, type Focus } from '../demo-kit';
import { cn } from '@/lib/utils';

// One live chat for three teams: presence, the shared plan (chat/PlanPanel.tsx), comments with a mention.

// together, edit the plan, plan steers the answer, comment + mention, next question
const DURATIONS = [1800, 2200, 2800, 3000, 3200];

const FOCUS: Focus[] = [WIDE, { x: 23, y: 6, w: 70, h: 26 }, { x: 23, y: 6, w: 70, h: 62 }, { x: 23, y: 42, w: 70, h: 44 }, WIDE];

const CURSOR: CursorState[] = [
  { x: 60, y: 50, hidden: true },
  { x: 38.5, y: 10.5 },
  { x: 60, y: 22, hidden: true },
  { x: 60, y: 22, hidden: true },
  { x: 60, y: 22, hidden: true },
];

// Illustrative ICP households per 1,000 households (ACS 2021 1-year), change since 2019, median gross rent.
const METROS: [string, string, string, string][] = [
  ['Austin–Round Rock, TX', '92', '+38', '$1,526'],
  ['Seattle–Tacoma, WA', '88', '+31', '$1,773'],
  ['San Francisco–Oakland, CA', '86', '+27', '$2,129'],
  ['Denver–Aurora, CO', '84', '+33', '$1,622'],
];

export function CollabDemo() {
  const { ref, step } = useTimeline(DURATIONS);
  const steered = step >= 2;
  const rents = step >= 4;

  return (
    <DemoWindow
      timelineRef={ref}
      url="nookly.query.new/chat/launch-metros"
      width={1280}
      height={800}
      focus={FOCUS[step]}
      cursor={CURSOR[step]}
      label="A startup's founder, growth lead and data lead share one live analysis of where to launch: they see who is there, one of them edits the shared plan and the answer follows, and a comment mentions a teammate."
    >
      <div className="flex size-full">
        <ReplicaSidebar
          conversations={[
            ['Launch metros', '11:02'],
            ['Market size and launch metro', 'Yesterday'],
            ['Seed deck: market slide', 'Yesterday'],
          ]}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <ReplicaHeader
            title="Launch metros"
            unread={step >= 3 ? 1 : 0}
            actions={
              <>
                <Presence people={['MC', 'DP', 'PS']} />
                <HeaderAction>2 Artifacts</HeaderAction>
                <HeaderAction>Share</HeaderAction>
              </>
            }
          />

          <section className="shrink-0 border-b border-border bg-muted/50">
            <div className="mx-auto flex max-w-4xl items-center gap-2 px-4 py-2">
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
              <ListChecks className="h-4 w-4" />
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Plan</span>
              <span className="text-xs tabular-nums">{steered ? '3/4' : '2/4'}</span>
              <span className={cn('inline-flex h-6 items-center gap-1 rounded-field px-2 text-xs font-medium', step === 1 && 'bg-accent')}><Pencil className="size-3" /> Edit</span>
            </div>
            <div className="mx-auto max-w-4xl px-4 pb-3">
              <p className="mb-2 text-sm">Pick the metros Nookly launches in first.</p>
              <ol className="space-y-1.5">
                <PlanStep state="done">Estimate ICP households for every metro of 1M+ people</PlanStep>
                <PlanStep state="done">
                  {step === 1 ? (
                    <span className="rounded-field border border-input bg-background px-2 py-0.5">Rank by ICP density, with growth since 2019<span className="ml-px inline-block h-4 w-px translate-y-0.5 animate-pulse bg-foreground" /></span>
                  ) : steered ? 'Rank by ICP density, with growth since 2019' : 'Rank by ICP density'}
                </PlanStep>
                <PlanStep state={steered ? 'done' : 'active'}>Check every gap against its margin of error</PlanStep>
                <PlanStep state={rents ? 'active' : 'pending'}>Add median gross rent</PlanStep>
              </ol>
            </div>
          </section>

          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div className="absolute inset-x-0 bottom-0 py-4">
              <UserMessage initials="MC" name="Maya Chen" time="11:02">Which metros should we launch in first?</UserMessage>
              <div className="-mt-4">
                <AssistantMessage
                  steps={<Steps headline="Ranked 4 metros by ICP density" rows={[]} open={false} />}
                  below={
                    <>
                      <div className="mt-0.5 flex items-center gap-2 px-1">
                        <span className="inline-flex items-center gap-1 rounded-full border border-border px-1.5 py-0.5 text-xs">👍 2</span>
                        <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground"><MessageSquare className="h-3.5 w-3.5" /> <span className="font-medium">2</span></span>
                      </div>
                      {step >= 3 && (
                        <div className="mt-1 w-full rounded-surface border border-input bg-card animate-in fade-in slide-in-from-top-1">
                          <div className="flex items-center gap-2 px-4 py-2 text-sm font-medium">
                            <MessageSquare className="h-4 w-4" /> Comments <span className="rounded-full bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">2</span>
                          </div>
                          <div className="space-y-3 px-4 pb-3">
                            <Comment initials="PS" name="priya" time="11:04">
                              <span className="font-medium text-primary-text">@dev@nookly.co</span> is Austin really ahead of Seattle, or is that inside the margin of error?
                            </Comment>
                            <div className="ml-8">
                              <Comment initials="DP" name="dev" time="11:04">Really ahead: the gap is wider than both 90% margins of error. It reads the same certified cube as the seed deck.</Comment>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  }
                >
                  <p className="my-2 leading-relaxed">Four metros have more than 80 ICP households per 1,000:</p>
                  <table className="my-2 w-full border-collapse text-sm">
                    <thead>
                      <tr>
                        <th className="border border-border px-3 py-2 text-left font-semibold">Metro</th>
                        <th className="border border-border px-3 py-2 text-left font-semibold">ICP per 1,000</th>
                        {steered && <th className="border border-border px-3 py-2 text-left font-semibold">Since 2019</th>}
                        {rents && <th className="border border-border px-3 py-2 text-left font-semibold">Median rent</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {METROS.map(([metro, density, growth, rent]) => (
                        <tr key={metro}>
                          <td className="border border-border px-3 py-2">{metro}</td>
                          <td className="border border-border px-3 py-2">{density}</td>
                          {steered && <td className="border border-border px-3 py-2 animate-in fade-in">{growth}</td>}
                          {rents && <td className="border border-border px-3 py-2 animate-in fade-in">{rent}/mo</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </AssistantMessage>
              </div>
              {rents && (
                <div className="animate-in fade-in slide-in-from-bottom-2">
                  <UserMessage initials="PS" name="Priya Shah" time="11:05">Add median rent so we can test pricing by metro.</UserMessage>
                </div>
              )}
            </div>
          </div>
          <ReplicaComposer />
        </div>
      </div>
    </DemoWindow>
  );
}

function PlanStep({ state, children }: { state: 'done' | 'active' | 'pending'; children: React.ReactNode }) {
  return (
    <li className={cn('flex items-start gap-2 text-sm', state === 'done' && 'text-muted-foreground', state === 'active' && 'font-medium')}>
      {state === 'done' && <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />}
      {state === 'active' && <LoaderCircle className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-status-running" />}
      {state === 'pending' && <Circle className="mt-0.5 h-4 w-4 shrink-0 text-input" />}
      <span>{children}</span>
    </li>
  );
}

function Comment({ initials, name, time, children }: { initials: string; name: string; time: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground">{initials}</span>
      <div className="min-w-0">
        <div className="flex items-baseline gap-2"><span className="truncate text-sm font-medium">{name}</span><span className="text-xs text-muted-foreground">{time}</span></div>
        <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-foreground">{children}</p>
      </div>
    </div>
  );
}
