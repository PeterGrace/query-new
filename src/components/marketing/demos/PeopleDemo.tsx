'use client';

import { ChevronDown, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AdminCard, AdminFrame } from '../app-replica';
import { DemoWindow, Typed, WIDE, useTimeline, type CursorState, type Focus } from '../demo-kit';
import { cn } from '@/lib/utils';

// Settings → Admin → Users (UserAccessManager.tsx): invite, change a role, disable someone.

// list, type invite, invited, promote, disable, settle
const DURATIONS = [1500, 2400, 1600, 2000, 2400, 2200];

const FOCUS: Focus[] = [WIDE, { x: 27, y: 28, w: 70, h: 30 }, { x: 27, y: 28, w: 70, h: 34 }, { x: 27, y: 56, w: 70, h: 40 }, { x: 27, y: 56, w: 70, h: 40 }, WIDE];

const CURSOR: CursorState[] = [
  { x: 50, y: 40 },
  { x: 50, y: 37 },
  { x: 84, y: 37 },
  { x: 81, y: 75 },
  { x: 88.5, y: 88 },
  { x: 88.5, y: 88, hidden: true },
];

const INVITEE = 'lee@nookly.co';

const USERS: [string, string, string][] = [
  ['maya@nookly.co', 'Owner', 'Last active today'],
  ['dev@nookly.co', 'Admin', 'Last active today'],
  ['sam@nookly.co', 'Member', 'Last active yesterday'],
  ['priya@nookly.co', 'Member', 'Last active today'],
  ['jordan@advisorco.com', 'Member', 'Last active Nov 2'],
];

export function PeopleDemo() {
  const { ref, step, cycle } = useTimeline(DURATIONS);

  return (
    <DemoWindow
      timelineRef={ref}
      url="nookly.query.new/settings/admin/users"
      width={1180}
      height={820}
      focus={FOCUS[step]}
      cursor={CURSOR[step]}
      label="In Users, the owner invites a teammate, gives a data expert the admin role so they can maintain the context, and disables an outside advisor, which signs them out and revokes their MCP tokens."
    >
      <AdminFrame active="Users">
        <AdminCard title="Users" description="Roles and access for everyone who has signed in or been added">
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Admins can use admin tools and manage members and admins. Owners can also manage owners. Disabling a user signs them out and revokes their MCP tokens.
            </p>
            <div className="space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center gap-2">
                <div className={cn('flex h-9 min-w-48 flex-1 items-center rounded-field border border-input px-3 text-sm shadow-xs', step === 1 ? 'text-foreground' : 'text-placeholder')}>
                  {step === 1 ? <Typed key={cycle} text={INVITEE} active cps={22} /> : 'name@company.com'}
                </div>
                <Select value="Member" />
                <Button size="sm" tabIndex={-1}>Add member</Button>
              </div>
              <p className="text-xs text-muted-foreground">They get this role the first time they sign in, within 14 days. They still have to pass your sign-in rules: Google, @nookly.co.</p>
              {step >= 2 && (
                <div className="divide-y divide-border rounded-md border border-border animate-in fade-in">
                  <div className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="flex items-center gap-2">{INVITEE} <Badge variant="secondary">Member</Badge> <span className="text-xs text-muted-foreground">Waiting for first sign-in · expires Dec 2</span></span>
                    <span className="flex gap-1"><Button variant="ghost" size="sm" tabIndex={-1}>Resend</Button><Button variant="ghost" size="sm" tabIndex={-1}>Cancel</Button></span>
                  </div>
                </div>
              )}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <div className="flex h-9 items-center rounded-field border border-input pl-9 text-sm text-placeholder shadow-xs">Search users by email...</div>
            </div>
            <div className="divide-y divide-border rounded-md border border-border">
              {USERS.map(([email, role, active], i) => {
                const shownRole = email.startsWith('priya') && step >= 3 ? 'Admin' : role;
                const disabled = email.startsWith('jordan') && step >= 4;
                return (
                  <div key={email} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-medium">
                        {email}
                        {i === 0 && <Badge variant="secondary">You</Badge>}
                        {disabled && <Badge variant="destructive">Disabled</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground">{active}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Select value={shownRole} changed={shownRole !== role} />
                      {i > 0 && <Button variant="outline" size="sm" tabIndex={-1}>{disabled ? 'Enable' : 'Disable'}</Button>}
                      {i > 0 && <Button variant="outline" size="sm" tabIndex={-1}>Remove</Button>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </AdminCard>
      </AdminFrame>
    </DemoWindow>
  );
}

function Select({ value, changed = false }: { value: string; changed?: boolean }) {
  return (
    <span className={cn('flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-sm transition-colors', changed && 'ring-2 ring-primary/20')}>
      {value} <ChevronDown className="size-3.5 text-muted-foreground" />
    </span>
  );
}
