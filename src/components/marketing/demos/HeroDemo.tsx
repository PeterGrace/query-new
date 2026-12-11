'use client';

import { AnswerActions, AssistantMessage, ChartCard, HeaderAction, Presence, ReplicaComposer, ReplicaHeader, ReplicaSidebar, Steps, UserMessage } from '../app-replica';
import { DemoWindow, Typed, WIDE, useTimeline, type CursorState, type Focus } from '../demo-kit';
import { cn } from '@/lib/utils';

const QUESTION = 'How big is our market, and where should we launch first?';

// idle, typing, sent, working, answer + chart, open SQL, settle
const DURATIONS = [900, 2600, 800, 2800, 3000, 3000, 3600];

const FOCUS: Focus[] = [
  WIDE,
  { x: 28, y: 76, w: 64, h: 24 },
  WIDE,
  { x: 23, y: 52, w: 70, h: 34 },
  { x: 23, y: 24, w: 70, h: 60 },
  { x: 23, y: 48, w: 70, h: 38 },
  WIDE,
];

const CURSOR: CursorState[] = [
  { x: 50, y: 86 },
  { x: 50, y: 86, hidden: true },
  { x: 88.5, y: 91 },
  { x: 60, y: 40, hidden: true },
  { x: 91, y: 79 },
  { x: 91, y: 62 },
  { x: 91, y: 62, hidden: true },
];

const STEPS = [
  'Read knowledge.md',
  'Matched CUBE_ICP_BY_METRO · required filter: metros of 1M+ people',
  'Ran 3 queries on BigQuery',
  'Checked its findings against its own queries',
];

// Illustrative ICP households per 1,000 households, ACS 2021 1-year.
const DENSITY = [
  ['Austin', 92],
  ['Seattle', 88],
  ['San Francisco', 86],
  ['Denver', 84],
  ['Washington', 81],
  ['Raleigh', 79],
  ['Boston', 74],
  ['Atlanta', 66],
] as const;

const SQL = `SELECT dim_metro,
       metric_icp_households * 1000 / metric_households AS icp_per_1000
FROM marts.cube_icp_by_metro  -- built on bigquery-public-data.census_bureau_acs
WHERE dim_metro_pop_band = '1m_plus'  -- required by semantic.yaml
  AND dim_acs_release = '2021_1yr'
ORDER BY icp_per_1000 DESC`;

export function HeroDemo() {
  const { ref, step, cycle } = useTimeline(DURATIONS);
  const working = step === 3;
  const answered = step >= 4;

  return (
    <DemoWindow
      timelineRef={ref}
      url="nookly.query.new/chat/market-size"
      width={1280}
      height={800}
      focus={FOCUS[step]}
      cursor={CURSOR[step]}
      label="A startup founder asks how big their market is and where to launch first; query.new sizes it from US Census data with the startup's own ICP definition, charts the densest metros, and shows the SQL it ran on BigQuery."
    >
      <div className="flex size-full">
        <ReplicaSidebar
          active={0}
          conversations={[
            ['Market size and launch metro', '14:14'],
            ['Seed deck: market slide', '11:02'],
            ['ICP density by county', '09:47'],
            ['Pricing vs median rent', '08:30'],
          ]}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <ReplicaHeader
            title="Market size and launch metro"
            actions={
              <>
                <Presence people={['MC', 'DP']} />
                <HeaderAction>1 Artifact</HeaderAction>
                <HeaderAction>Share</HeaderAction>
              </>
            }
          />
          {/* Bottom-anchored, like a chat scrolled to its newest message. */}
          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div className="absolute inset-x-0 bottom-0 py-4">
            {step >= 2 && (
              <div className="animate-in fade-in slide-in-from-bottom-2 duration-300">
                <UserMessage initials="MC" name="Maya Chen" time="14:14">{QUESTION}</UserMessage>
              </div>
            )}
            {step >= 3 && (
              <div className="-mt-4 animate-in fade-in duration-300">
                <AssistantMessage
                  steps={
                    <Steps
                      key={cycle}
                      headline="Checked its findings against its own queries"
                      rows={STEPS}
                      open={working}
                      shown={working ? 3 : STEPS.length}
                    />
                  }
                  below={
                    answered && (
                      <div className="w-full animate-in fade-in slide-in-from-bottom-2 duration-500">
                        <ChartCard title="ICP households per 1,000 households, metros of 1M+" sql={<pre className="font-mono text-xs leading-5 text-foreground">{SQL}</pre>} sqlOpen={step >= 5}>
                          <Bars />
                        </ChartCard>
                        {step >= 6 && <AnswerActions />}
                      </div>
                    )
                  }
                >
                  {answered ? (
                    <p className="my-1 leading-relaxed">
                      <strong>About 5.9M US households fit your ICP: a $2.8B market at $40 a month.</strong> The top 20 metros hold 3.6M of them
                      ($1.7B). Launch in Austin: 92 ICP households per 1,000, the densest of any large metro.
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

function Bars() {
  return (
    <div className="px-2">
      <div className="flex h-[120px] items-end gap-4 border-b border-border">
        {DENSITY.map(([metro, value]) => (
          <div key={metro} className="flex flex-1 flex-col items-center gap-1">
            <span className="text-[10px] text-muted-foreground">{value}</span>
            <div className={cn('w-full rounded-t-sm', metro === 'Austin' ? 'bg-chart-5' : 'bg-chart-1')} style={{ height: `${(value - 50) * 2.2}px` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-4">
        {DENSITY.map(([metro]) => (
          <span key={metro} className="flex-1 truncate text-center text-[10px] text-muted-foreground">{metro}</span>
        ))}
      </div>
    </div>
  );
}
