'use client';

import { History, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AdminCard, AdminFrame, ReplicaDiff, ReplicaToast } from '../app-replica';
import { DemoWindow, WIDE, useTimeline, type CursorState, type Focus } from '../demo-kit';
import { cn } from '@/lib/utils';

// Settings → Admin → Config history (OrgConfigHistory.tsx): diff, restore with an inline confirm.

// v42's diff, read it, pick v41, confirm, restored, settle
const DURATIONS = [1600, 2800, 1600, 2600, 2600, 2000];

const FOCUS: Focus[] = [WIDE, { x: 27, y: 50, w: 70, h: 38 }, WIDE, { x: 27, y: 64, w: 70, h: 30 }, { x: 27, y: 18, w: 70, h: 36 }, WIDE];

const CURSOR: CursorState[] = [
  { x: 60, y: 30 },
  { x: 60, y: 30, hidden: true },
  { x: 45, y: 31 },
  { x: 40, y: 75 },
  { x: 35, y: 86 },
  { x: 35, y: 86, hidden: true },
];

const VERSIONS: [string, string, string, string][] = [
  ['42', 'Nov 18, 14:02', 'sam@nookly.co', 'Simplify the ICP cube'],
  ['41', 'Nov 16, 09:31', 'dev@nookly.co', 'Size markets in households'],
  ['40', 'Nov 13, 17:20', 'maya@nookly.co', 'Seed deck starter questions'],
  ['39', 'Nov 11, 10:05', 'dev@nookly.co', 'Imported from staging'],
];

export function HistoryDemo() {
  const { ref, step } = useTimeline(DURATIONS);
  const selected = step >= 2 ? '41' : '42';
  const restored = step >= 4;
  const versions: [string, string, string, string][] = restored ? [['43', 'Nov 18, 14:20', 'dev@nookly.co', 'Restored v41'], ...VERSIONS] : VERSIONS;
  const current = restored ? '43' : '42';

  return (
    <DemoWindow
      timelineRef={ref}
      url="nookly.query.new/settings/admin/history"
      width={1180}
      height={820}
      focus={FOCUS[step]}
      cursor={CURSOR[step]}
      label="In Config history, a data expert sees that version 42 removed the ICP's required filter to metros of 1 million people or more, picks version 41, and restores it as a new version 43."
    >
      <AdminFrame active="Config history">
        <AdminCard
          title="Config history"
          description="Every saved version of the org config, who saved it and what changed. Restoring a version saves it again as the newest one."
        >
          <div className="space-y-6">
            <div className="divide-y divide-border overflow-hidden rounded-md border border-border">
              {versions.map(([v, date, who, note]) => (
                <div key={v} className={cn('flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-sm', v === selected && 'bg-muted', restored && v === '43' && 'animate-in fade-in')}>
                  <span className="font-mono font-medium">v{v}</span>
                  {v === current && <span className="rounded bg-primary/10 px-1.5 text-xs text-primary-text">current</span>}
                  <span className="text-muted-foreground">{date}</span>
                  <span>{who}</span>
                  <span className="text-muted-foreground">· {note}</span>
                </div>
              ))}
            </div>

            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <h3 className="font-medium"><History className="mr-1 inline h-4 w-4" />v{selected}</h3>
                <span className="text-sm text-muted-foreground">Compared with</span>
                <span className="flex h-8 items-center rounded-md border border-border bg-background px-2 text-sm">the version before it</span>
              </div>
              <p className="text-xs text-muted-foreground">What v{selected} changed from v{Number(selected) - 1}.</p>
              {selected === '42' ? (
                <ReplicaDiff
                  file="semantic.yaml"
                  hunk="@@ -11,9 +11,6 @@"
                  lines={[
                    [' ', '  - name: NOOKLY.MARTS.CUBE_ICP_BY_METRO'],
                    [' ', '    primary: true'],
                    ['-', '    requiredFilters:'],
                    ['-', '      - column: DIM_METRO_POP_BAND'],
                    ['-', '        values: [1m_plus]'],
                    [' ', '    inputTables: [census_bureau_acs.cbsa_2019_1yr, census_bureau_acs.cbsa_2021_1yr]'],
                  ]}
                />
              ) : (
                <ReplicaDiff
                  file="knowledge.md"
                  hunk="@@ -9,3 +9,4 @@"
                  lines={[
                    [' ', '- Households earning $100K+ with a remote worker, in metros of 1M+ people.'],
                    [' ', '- ACS tables don’t cross income with remote work. Call the ICP count an estimate.'],
                    ['+', '- Size markets in households, not people: we sell one plan per household.'],
                  ]}
                />
              )}
              {selected === '41' && !restored && (
                step === 3 ? (
                  <div className="space-y-3 rounded-md border border-border p-3 text-sm animate-in fade-in">
                    <p>Save v41&apos;s files as a new version, v43? Nothing is deleted: you can restore v42 the same way.</p>
                    <div className="flex gap-2">
                      <Button size="sm" tabIndex={-1}><RotateCcw className="h-4 w-4" /> Restore v41</Button>
                      <Button variant="outline" size="sm" tabIndex={-1}>Cancel</Button>
                    </div>
                  </div>
                ) : (
                  <Button variant="outline" size="sm" tabIndex={-1}><RotateCcw className="h-4 w-4" /> Restore this version</Button>
                )
              )}
            </div>
          </div>
        </AdminCard>
      </AdminFrame>

      {restored && step < 5 && (
        <div className="absolute bottom-6 left-1/2 z-30 -translate-x-1/2 animate-in fade-in slide-in-from-bottom-2">
          <ReplicaToast>Restored v41 as v43</ReplicaToast>
        </div>
      )}
    </DemoWindow>
  );
}
