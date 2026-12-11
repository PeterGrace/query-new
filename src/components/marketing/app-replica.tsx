import { AppWindow, ArrowLeft, Bell, Check, Copy, LayoutDashboard, Plus, Search, Tag } from 'lucide-react';
import type { ReactNode } from 'react';
import { QueryWordmark } from '@/components/brand/QueryLogo';
import { MenuIcon } from '@/components/icons/MenuIcon';
import { SettingsIcon } from '@/components/icons/SettingsIcon';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/*
 * Static replicas of the app's own screens for the marketing demos, built from
 * the app's tokens, icons and ui/ primitives with the classes of the real
 * components (cited per piece), so the demos look like the product. Rendered
 * inside DemoWindow's inert, aria-hidden frame: nothing here is interactive.
 */

/** components/layout/AppHeader.tsx */
export function ReplicaHeader({ title, actions, unread }: { title?: string; actions?: ReactNode; unread?: number }) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="flex size-9 items-center justify-center rounded-full"><MenuIcon className="h-5 w-5" /></span>
        <QueryWordmark aria-hidden className="block h-5 w-auto shrink-0" />
        {title && (
          <>
            <span className="text-muted-foreground">-</span>
            <span className="truncate font-semibold text-muted-foreground">{title}</span>
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {actions}
        <span className="relative flex size-9 items-center justify-center rounded-full">
          <Bell className="h-5 w-5" />
          {!!unread && (
            <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-white">
              {unread}
            </span>
          )}
        </span>
        <span className="flex size-9 items-center justify-center rounded-full"><LayoutDashboard className="h-5 w-5" /></span>
        <span className="flex size-9 items-center justify-center rounded-full"><AppWindow className="h-5 w-5" /></span>
        <span className="flex size-9 items-center justify-center rounded-full"><SettingsIcon className="h-5 w-5" /></span>
      </div>
    </div>
  );
}

/** components/history/HistorySidebar.tsx */
export function ReplicaSidebar({ conversations, active = 0 }: { conversations: [string, string][]; active?: number }) {
  return (
    <div className="flex h-full w-72 shrink-0 flex-col border-r border-border bg-sidebar">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-2 py-3">
        <Button size="sm" className="ml-auto h-8 px-3" tabIndex={-1}>
          <Plus className="mr-1.5 size-3.5" /> New chat
        </Button>
      </div>
      <div className="shrink-0 border-b border-border px-3 py-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <div className="flex h-9 items-center rounded-field border border-input pl-9 text-sm text-placeholder shadow-xs">Search conversations...</div>
        </div>
        <div className="mt-2">
          <span className="inline-flex h-9 items-center gap-1.5 rounded-field border border-input bg-background px-3 text-xs font-medium shadow-xs">
            <Tag className="h-3.5 w-3.5" /> Labels
          </span>
        </div>
      </div>
      <div className="py-2">
        <div className="px-4 py-2"><span className="text-xs font-medium uppercase tracking-wide text-neutral-400">Today</span></div>
        {conversations.map(([title, time], i) => (
          <div key={title} className={cn('relative mx-2 mb-1 rounded-lg', i === active && 'bg-neutral-100')}>
            {i === active && <span className="absolute bottom-3 left-1 top-3 w-1 rounded-full bg-sidebar-foreground" />}
            <div className="py-3 pl-4 pr-3">
              <div className="line-clamp-2 text-sm font-medium leading-snug text-neutral-900">{title}</div>
              <div className="mt-1 text-xs text-neutral-400">{time}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** chat/PresenceIndicator.tsx */
export function Presence({ people }: { people: string[] }) {
  return (
    <span className="flex items-center -space-x-1.5 rounded-full px-1 py-0.5">
      {people.map((initials) => (
        <span key={initials} className="relative flex size-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium ring-2 ring-background">
          {initials}
        </span>
      ))}
    </span>
  );
}

/** The chat header's ghost text buttons (Artifacts, Export, Share). */
export function HeaderAction({ children }: { children: ReactNode }) {
  return <span className="inline-flex h-8 items-center gap-1.5 rounded-field px-3 text-xs font-medium">{children}</span>;
}

/** chat/MessageBubble.tsx: a user row, right-aligned. */
export function UserMessage({ initials, name, time, children }: { initials: string; name?: string; time?: string; children: ReactNode }) {
  return (
    <div className="flex flex-row-reverse gap-3 px-4 py-4">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">{initials}</span>
      <div className="flex max-w-[85%] flex-col items-end gap-1">
        <div className="rounded-surface bg-muted px-4 py-2.5 text-foreground">
          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{children}</div>
        </div>
        {(name || time) && <Meta name={name} time={time} />}
      </div>
    </div>
  );
}

/** chat/MessageBubble.tsx: an assistant row, its steps line above the card, extras (chart, actions) below. */
export function AssistantMessage({
  steps,
  children,
  below,
  menu,
}: {
  steps?: ReactNode;
  children: ReactNode;
  below?: ReactNode;
  /** Shows the bubble's ⋮ menu trigger, as on hover. */
  menu?: boolean;
}) {
  return (
    <div className="flex gap-3 px-4 py-4">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">QN</span>
      <div className="flex min-w-0 max-w-[85%] flex-1 flex-col items-start gap-1">
        {steps}
        <div className="relative min-w-0 max-w-full rounded-surface border border-input bg-card px-4 py-2.5 text-sm text-foreground">
          {menu && (
            <span className="absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-full bg-border">
              <svg viewBox="0 0 24 24" className="size-4" fill="currentColor"><circle cx="12" cy="5" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="12" cy="19" r="1.6" /></svg>
            </span>
          )}
          {children}
        </div>
        {below}
      </div>
    </div>
  );
}

function Meta({ name, time }: { name?: string; time?: string }) {
  return (
    <div className="flex items-center gap-1.5 px-1">
      {name && <span className="text-[11px] font-medium text-muted-foreground">{name}</span>}
      {time && <span className="text-[11px] text-placeholder">{time}</span>}
    </div>
  );
}

/** The collapsible steps line above an answer, and chat/ToolActivityTree.tsx rows. */
export function Steps({ headline, rows, open = true, shown = rows.length }: { headline: string; rows: string[]; open?: boolean; shown?: number }) {
  const done = shown >= rows.length;
  return (
    <div className="mb-2 w-full px-1">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <StepIcon done={done} />
        <span className="min-w-0 truncate">{done ? headline : rows[Math.max(0, shown - 1)] ?? headline}</span>
        <span className="ml-auto shrink-0 text-placeholder">▾</span>
      </div>
      {open && (
        <div className="mt-1.5 space-y-1.5 pl-5">
          {rows.slice(0, shown).map((row, i) => (
            <div key={row} className="flex items-center gap-2 text-xs text-muted-foreground">
              <StepIcon done={i < shown - 1 || done} />
              <span className="min-w-0 truncate">{row}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function StepIcon({ done }: { done: boolean }) {
  return done ? (
    <Check className="h-3 w-3 shrink-0 text-green-500" strokeWidth={3} />
  ) : (
    <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0 animate-spin text-status-running" fill="none" stroke="currentColor" strokeWidth="3">
      <path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" />
    </svg>
  );
}

/** The assistant action row: Copy, Download CSV, Ask Data Team, thumbs. */
export function AnswerActions({ csv = true }: { csv?: boolean }) {
  const pill = 'inline-flex h-6 items-center gap-1.5 rounded-full border border-border px-2.5 text-xs font-medium text-muted-foreground';
  return (
    <div className="mt-1.5 flex w-full flex-wrap items-start gap-2 px-1">
      <span className={pill}><Copy className="size-3.5" /> Copy</span>
      {csv && <span className={pill}>Download CSV</span>}
      <span className={pill}>Ask Data Team</span>
      <span className="flex items-center gap-1 text-muted-foreground">
        <ThumbIcon /> <ThumbIcon down />
      </span>
    </div>
  );
}

function ThumbIcon({ down = false }: { down?: boolean }) {
  return (
    <span className="flex size-6 items-center justify-center rounded-full">
      <svg viewBox="0 0 24 24" className={cn('size-3.5', down && 'rotate-180')} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 10v11M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.4 7A2 2 0 0 1 18.4 21H7V10l4-8a3 3 0 0 1 4 3.9Z" />
      </svg>
    </span>
  );
}

/** An inline chart card (MessageBubble.tsx:595, document/ChartView.tsx) with its SQL panel. */
export function ChartCard({ title, children, sql, sqlOpen = false }: { title: string; children: ReactNode; sql?: ReactNode; sqlOpen?: boolean }) {
  return (
    <div className="w-full rounded-surface border border-input bg-card p-3">
      <h3 className="text-base font-medium text-foreground">{title}</h3>
      <div className="mt-3 rounded-lg bg-background">{children}</div>
      {sql && (
        <div className="mt-2 rounded-lg border border-border bg-muted/30">
          <div className="flex w-full items-center justify-between px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <span className="font-mono">SQL</span>
            <span>{sqlOpen ? 'Hide' : 'View'}</span>
          </div>
          {sqlOpen && <div className="border-t border-border px-3 py-2">{sql}</div>}
        </div>
      )}
    </div>
  );
}

/** chat/InputArea.tsx + Composer.tsx, at the composer's wide (@xl) size. */
export function ReplicaComposer({ children, placeholder = 'Ask about your data...', ready = false }: { children?: ReactNode; placeholder?: string; ready?: boolean }) {
  return (
    <div className="bg-background p-4 pb-6">
      <div className="mx-auto w-full max-w-[820px] rounded-composer-lg border border-input bg-card shadow-surface">
        <div className={cn('min-h-14 px-[34px] pb-1 pt-6 text-[19px] leading-[1.4]', children ? 'text-foreground' : 'text-placeholder')}>
          {children ?? placeholder}
        </div>
        <div className="flex items-center gap-1.5 pb-3 pl-6 pr-[22px] text-icon">
          <ToolbarGlyph d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5h.01" />
          <span className="ml-auto flex items-center gap-1">
            <ToolbarGlyph d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0" />
            <ToolbarGlyph d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3M19 10v2a7 7 0 0 1-14 0v-2M12 19v3" />
            <span className={cn('flex size-[52px] items-center justify-center rounded-full', ready ? 'bg-primary text-primary-foreground' : 'bg-border text-placeholder')}>
              <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}

function ToolbarGlyph({ d }: { d: string }) {
  return (
    <span className="flex size-10 items-center justify-center rounded-full">
      <svg viewBox="0 0 24 24" className="size-6 stroke-[1.6]" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
    </span>
  );
}

/** app/settings/admin/layout.tsx + components/settings/AdminNav.tsx, with the history panel closed. */
const ADMIN_NAV = ['Company & sign-in', 'Branding', 'Users', 'Secrets', 'Connectors', 'Warehouse', 'LLM', 'Semantic layer', 'Config files', 'Config history', 'Evals', 'Audit log', 'Query history'];

export function AdminFrame({ active, children }: { active: string; children: ReactNode }) {
  return (
    <div className="flex size-full flex-col bg-background">
      <ReplicaHeader />
      <div className="mx-auto w-full max-w-5xl flex-1 space-y-6 p-6">
        <h1 className="text-3xl font-bold">Admin</h1>
        <div className="flex items-start gap-6">
          <nav className="w-52 shrink-0 space-y-1">
            <span className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground"><ArrowLeft className="size-4" /> Settings</span>
            {ADMIN_NAV.map((item) => (
              <span key={item} className={cn('block rounded-md px-3 py-2 text-sm', item === active ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground')}>
                {item}
              </span>
            ))}
          </nav>
          <div className="min-w-0 w-full flex-1 space-y-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** The admin page pattern: one Card with a title and description. */
export function AdminCard({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** components/settings/FileDiff.tsx */
export function ReplicaDiff({ file, hunk, lines }: { file: string; hunk: string; lines: [' ' | '+' | '-', string][] }) {
  const added = lines.filter(([k]) => k === '+').length;
  const removed = lines.filter(([k]) => k === '-').length;
  return (
    <div className="overflow-hidden rounded-md border border-border">
      <div className="flex items-center gap-3 border-b border-border bg-muted/50 px-3 py-1.5 text-xs">
        <span className="font-mono font-medium">{file}</span>
        {added > 0 && <span className="text-green-700">+{added}</span>}
        {removed > 0 && <span className="text-red-700">-{removed}</span>}
      </div>
      <pre className="overflow-hidden font-mono text-xs leading-5">
        <div className="bg-muted/30 px-3 text-muted-foreground">{hunk}</div>
        {lines.map(([kind, text], i) => (
          <div key={i} className={cn('px-3', kind === '+' && 'bg-green-500/10', kind === '-' && 'bg-red-500/10')}>
            {kind}
            {text}
          </div>
        ))}
      </pre>
    </div>
  );
}

/** A sonner toast, as the app's bottom-center Toaster shows it. */
export function ReplicaToast({ children }: { children: ReactNode }) {
  return (
    <div className="flex w-[356px] items-center gap-2 rounded-lg border border-border bg-background px-4 py-3 text-[13px] shadow-lg">
      <svg viewBox="0 0 20 20" className="size-4 shrink-0" fill="currentColor"><path fillRule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.86-9.81a.75.75 0 0 0-1.22-.88l-3.24 4.5-1.63-1.62a.75.75 0 0 0-1.06 1.06l2.25 2.25a.75.75 0 0 0 1.14-.09l3.76-5.22Z" clipRule="evenodd" /></svg>
      {children}
    </div>
  );
}

/** A dialog (ui/dialog.tsx) over a dimmed page. */
export function ReplicaDialog({ title, description, children, footer, className }: { title: string; description?: ReactNode; children: ReactNode; footer: ReactNode; className?: string }) {
  return (
    <div className="absolute inset-0 z-20 flex items-start justify-center bg-black/50 pt-12">
      <div className={cn('grid w-full max-w-3xl gap-4 rounded-lg border border-border bg-background p-6 shadow-lg', className)}>
        <div className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold leading-none">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {children}
        <div className="flex justify-end gap-2">{footer}</div>
      </div>
    </div>
  );
}
