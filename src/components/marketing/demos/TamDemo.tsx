'use client';

import { AssistantMessage, ReplicaComposer, ReplicaHeader, ReplicaSidebar, Steps, UserMessage } from '../app-replica';
import { DemoWindow, Typed, WIDE, useTimeline, type CursorState, type Focus } from '../demo-kit';

const QUESTION = 'What is our total addressable market?';

// idle, typing, sent, working, answer, settle
const DURATIONS = [900, 2200, 800, 2400, 3200, 3000];

const FOCUS: Focus[] = [WIDE, { x: 28, y: 76, w: 64, h: 24 }, WIDE, { x: 23, y: 50, w: 70, h: 36 }, { x: 23, y: 50, w: 70, h: 36 }, WIDE];

const CURSOR: CursorState[] = [
  { x: 50, y: 86 },
  { x: 50, y: 86, hidden: true },
  { x: 88.5, y: 91 },
  { x: 60, y: 40, hidden: true },
  { x: 60, y: 40, hidden: true },
  { x: 60, y: 40, hidden: true },
];

const STEPS = ['Read knowledge.md', 'Matched CUBE_ICP_BY_METRO', 'Ran 2 queries on BigQuery', 'Checked its findings against its own queries'];

export function TamDemo() {
  const { ref, step, cycle } = useTimeline(DURATIONS);
  const working = step === 3;
  const answered = step >= 4;

  return (
    <DemoWindow
      timelineRef={ref}
      url="nookly.query.new/chat/tam"
      width={1280}
      height={720}
      focus={FOCUS[step]}
      cursor={CURSOR[step]}
      label="A teammate asks for the total addressable market; query.new answers $2.8B a year from US Census data, after checking its findings against its own queries."
    >
      <div className="flex size-full">
        <ReplicaSidebar
          active={0}
          conversations={[
            ['Total addressable market', '15:42'],
            ['Market size and launch metro', '14:14'],
            ['Seed deck: market slide', '11:02'],
          ]}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <ReplicaHeader title="Total addressable market" />
          {/* Bottom-anchored, like a chat scrolled to its newest message. */}
          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div className="absolute inset-x-0 bottom-0 py-4">
              {step >= 2 && (
                <div className="animate-in fade-in slide-in-from-bottom-2 duration-300">
                  <UserMessage initials="DP" name="Dev Patel" time="15:42">{QUESTION}</UserMessage>
                </div>
              )}
              {step >= 3 && (
                <div className="-mt-4 animate-in fade-in duration-300">
                  <AssistantMessage
                    steps={
                      <Steps key={cycle} headline="Checked its findings against its own queries" rows={STEPS} open={working} shown={working ? 3 : STEPS.length} />
                    }
                  >
                    {answered ? (
                      <p className="my-1 leading-relaxed">
                        <strong>$2.8B</strong> a year: an estimated 5.9M US households fit your ICP, at $40 a month. The top 20 metros hold $1.7B of
                        it, your serviceable market.
                      </p>
                    ) : (
                      <span className="inline-block h-4 w-1.5 animate-pulse rounded-full bg-placeholder" />
                    )}
                  </AssistantMessage>
                </div>
              )}
            </div>
          </div>
          <ReplicaComposer ready={step === 1}>
            {step === 1 ? <Typed key={cycle} text={QUESTION} active cps={24} /> : undefined}
          </ReplicaComposer>
        </div>
      </div>
    </DemoWindow>
  );
}
