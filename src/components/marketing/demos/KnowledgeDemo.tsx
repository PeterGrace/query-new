'use client';

import { Bot, Pencil, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AdminCard, AdminFrame, ReplicaDialog, ReplicaDiff, ReplicaToast } from '../app-replica';
import { DemoWindow, WIDE, useTimeline, type CursorState, type Focus } from '../demo-kit';
import { cn } from '@/lib/utils';

// Settings → Admin → Config files with an agent proposal (ConfigFilesWorkspace.tsx, ConfigProposals.tsx).

// files, open review, read diff, accept, saved, settle
const DURATIONS = [1800, 1200, 2800, 1100, 2800, 2200];

const FOCUS: Focus[] = [WIDE, WIDE, { x: 16, y: 5, w: 68, h: 54 }, { x: 16, y: 5, w: 68, h: 54 }, { x: 27, y: 56, w: 70, h: 42 }, WIDE];

const CURSOR: CursorState[] = [
  { x: 70, y: 30 },
  { x: 92.5, y: 37.5 },
  { x: 70, y: 40, hidden: true },
  { x: 79, y: 52.5 },
  { x: 79, y: 52.5, hidden: true },
  { x: 79, y: 52.5, hidden: true },
];

const ADDED = 'Size markets in households, not people: we sell one plan per household.';

export function KnowledgeDemo() {
  const { ref, step } = useTimeline(DURATIONS);
  const accepted = step >= 4;

  return (
    <DemoWindow
      timelineRef={ref}
      url="nookly.query.new/settings/admin/files"
      width={1180}
      height={820}
      focus={FOCUS[step]}
      cursor={CURSOR[step]}
      label="In Config files, a data expert reviews an edit to knowledge.md that the agent proposed during someone's analysis, accepts it, and it is saved as a new org config version."
    >
      <AdminFrame active="Config files">
        <AdminCard
          title="Config files"
          description="The org config as files: knowledge.md, semantic.yaml, org.yaml and evals.yaml. View them, or edit one whole file; each save is checked like an import and stored as a new version in Config history."
        >
          <div className="space-y-4">
            <div className="space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-muted-foreground" />
                <h3 className="text-sm font-medium">Agent proposals</h3>
                {!accepted && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary-text">1 pending</span>}
              </div>
              {accepted ? (
                <p className="text-xs text-muted-foreground">
                  No pending proposals. When an admin agrees in chat, the agent can propose an edit to knowledge.md or semantic.yaml for review here.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  <li className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <div>
                        <span className="mr-2 font-mono text-xs text-muted-foreground">knowledge.md</span>
                        <span className="text-sm">Size markets in households, not people</span>
                      </div>
                      <div className="text-xs text-muted-foreground">priya@nookly.co, Nov 18 · View chat</div>
                    </div>
                    <Button variant="outline" size="sm" tabIndex={-1}>Review</Button>
                  </li>
                </ul>
              )}
            </div>

            <div className="inline-flex h-9 w-fit items-center rounded-lg bg-muted p-[3px] text-muted-foreground">
              {['knowledge.md', 'semantic.yaml', 'org.yaml', 'evals.yaml'].map((file) => (
                <span key={file} className={cn('rounded-md px-2.5 py-1 font-mono text-xs', file === 'knowledge.md' && 'bg-background text-foreground shadow-sm')}>{file}</span>
              ))}
            </div>

            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Markdown the chat and dashboard agents are told about your organization: facts they can&apos;t find on their own.
              </p>
              <div className="flex items-center gap-2">
                <Button size="sm" tabIndex={-1}><Pencil className="h-4 w-4" /> Edit</Button>
                <span className="inline-flex rounded-md border border-border p-0.5">
                  <span className="rounded bg-muted px-2 py-1 text-xs font-medium">Rendered</span>
                  <span className="rounded px-2 py-1 text-xs text-muted-foreground">Source</span>
                </span>
                <Button variant="ghost" size="sm" tabIndex={-1}><Search className="h-4 w-4" /> Search</Button>
                <span className="ml-auto font-mono text-xs text-muted-foreground">{accepted ? 'v42' : 'v41'}</span>
              </div>
              <div className="grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)] gap-3">
                <nav className="rounded-md border border-border p-2">
                  <div className="px-1 pb-1 text-xs font-medium text-muted-foreground">Outline</div>
                  {['How we size the market', 'Our ICP', 'Census estimates', 'Pricing'].map((item, i) => (
                    <div key={item} className="truncate rounded px-1 py-0.5 text-xs" style={{ paddingLeft: `${0.25 + (i ? 0.75 : 0)}rem` }}>{item}</div>
                  ))}
                </nav>
                <div className="h-[262px] overflow-hidden rounded-md border border-border px-4 py-3">
                  <h1 className="mb-2 text-xl font-semibold">How we size the market</h1>
                  <h2 className="text-lg font-semibold">Our ICP</h2>
                  <ul className="my-1 list-disc pl-5 text-sm leading-6">
                    <li>Households earning $100K+ with a remote worker, in metros of 1M+ people.</li>
                    <li>ACS tables don&apos;t cross income with remote work. Call the ICP count an estimate.</li>
                    {accepted && <li className="rounded bg-green-500/10 animate-in fade-in duration-700">{ADDED}</li>}
                  </ul>
                  <h2 className="text-lg font-semibold">Census estimates</h2>
                  <ul className="my-1 list-disc pl-5 text-sm leading-6">
                    <li>1-year estimates for metros; 5-year for places under 65,000 people.</li>
                    <li>Leave 2020 out of 1-year trends: that release was experimental.</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </AdminCard>
      </AdminFrame>

      {(step === 2 || step === 3) && (
        <ReplicaDialog
          title="Proposed edit to knowledge.md"
          description={
            <>
              <span className="block font-medium text-foreground">Size markets in households, not people</span>
              Proposed by the agent in priya@nookly.co&apos;s chat, Nov 18, on version 41. <span className="underline">View chat</span>
            </>
          }
          footer={
            <>
              <Button variant="outline" tabIndex={-1}>Close</Button>
              <Button variant="outline" tabIndex={-1}>Reject…</Button>
              <Button tabIndex={-1} className={cn(step === 3 && 'opacity-80')}>Accept and save</Button>
            </>
          }
        >
          <figure>
            <figcaption className="text-xs font-medium text-muted-foreground">Agent&apos;s summary of why</figcaption>
            <blockquote className="mt-1 border-l-2 border-border pl-3 text-sm text-muted-foreground">
              Priya&apos;s Austin sizing counted remote workers instead of their households and came out 1.6x too high. She confirmed Nookly sells one plan per household.
            </blockquote>
          </figure>
          <div className="space-y-1">
            <p className="text-sm font-medium">Proposed change</p>
            <ReplicaDiff
              file="knowledge.md"
              hunk="@@ -9,3 +9,4 @@"
              lines={[
                [' ', '## Our ICP'],
                [' ', '- Households earning $100K+ with a remote worker, in metros of 1M+ people.'],
                [' ', '- ACS tables don’t cross income with remote work. Call the ICP count an estimate.'],
                ['+', `- ${ADDED}`],
              ]}
            />
          </div>
        </ReplicaDialog>
      )}

      {accepted && step < 5 && (
        <div className="absolute bottom-6 left-1/2 z-30 -translate-x-1/2 animate-in fade-in slide-in-from-bottom-2">
          <ReplicaToast>Accepted: saved as org config version 42</ReplicaToast>
        </div>
      )}
    </DemoWindow>
  );
}
