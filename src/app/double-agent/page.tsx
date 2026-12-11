'use client';

import { Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowUpRight, CalendarDays, Filter, Megaphone, MessageSquare, Repeat, Rocket, ShieldCheck, Tags } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { ChatPanel } from '@/components/chat/ChatPanel';
import { InputArea } from '@/components/chat/InputArea';
import { SuggestionChip } from '@/components/chat/MessageList';
import { Button } from '@/components/ui/button';
import { Workbench } from '@/components/workbench/Workbench';
import { ShareAppButton } from '@/components/apps/ShareAppDialog';
import { StatusPill } from '@/components/workbench/StatusPill';
import { useBuilderChat, type BuilderToolEvent } from '@/hooks/useBuilderChat';
import { usePlan } from '@/hooks/usePlan';
import { PlanPanel, messageLinkTargets } from '@/components/chat/PlanPanel';
import { useWorkflowApp } from '@/hooks/useWorkflowApp';
import { cn } from '@/lib/utils';
import { estimateTypingMs, initialBuildActivity, reduceBuildActivity } from '@/lib/workflow-app/build-activity';

const STARTERS = [
  {
    icon: Rocket,
    title: 'Launch impact story',
    blurb: 'Did the launch move adoption and revenue?',
    prompt:
      'Tell the story of our most recent product launch: a headline on whether it moved adoption, weekly active users before vs after with the launch marked on the chart, which customer segments adopted fastest, the effect on paid conversion, and a closing recommendation.',
  },
  {
    icon: Megaphone,
    title: 'Campaign performance',
    blurb: 'Which channels brought customers who pay',
    prompt:
      'Build a marketing campaign performance story: headline on which channel drove the most new paying customers this quarter, signups and paid conversion by channel vs last quarter, cost-efficiency where data exists, the trend with campaign starts annotated, and what to shift budget toward.',
  },
  {
    icon: Filter,
    title: 'Funnel drop-off story',
    blurb: 'Where people fall out between signup and paying',
    prompt:
      'Tell the story of our signup-to-paid funnel: a headline on the biggest drop-off step, conversion at each step this month vs last month, how it differs by plan or acquisition source, and one recommendation for the step to fix first.',
  },
  {
    icon: CalendarDays,
    title: 'Weekly product pulse',
    blurb: 'What changed this week, in one page',
    prompt:
      'Build a weekly product pulse: a headline on the most important change this week, 3–4 key metrics (active users, signups, paid conversion, revenue) with week-over-week deltas and sparklines, what drove the biggest mover, and notable accounts to look at. Make the week selectable.',
  },
  {
    icon: Repeat,
    title: 'Retention story',
    blurb: 'Who sticks around, and who churns',
    prompt:
      'Tell our retention story: a headline on how retention is trending, monthly cohort retention with the best and worst cohorts highlighted, which plans or segments retain best, revenue at risk from declining accounts, and what to do about it.',
  },
  {
    icon: Tags,
    title: 'Pricing change story',
    blurb: 'What happened after we changed prices',
    prompt:
      'Tell the story of our latest pricing change: headline on its net effect on revenue, signups and paid conversion before vs after with the change annotated, shifts in plan mix, effect on expansion and churn, and a verdict on whether it worked.',
  },
];

export default function DoubleAgentPage() {
  return (
    <Suspense fallback={null}>
      <BuilderRoot />
    </Suspense>
  );
}

/**
 * The workflow + session the mounted builder is showing. The builder writes
 * it *before* it mirrors them into the URL (replaceState), so BuilderRoot can
 * tell its own URL updates apart from a navigation elsewhere. Module-level
 * rather than state/ref: it must be current in the very render the URL
 * change triggers, and there's only ever one builder on the page.
 */
let shownIdentity = { workflow: null as string | null, session: null as string | null };

/**
 * /double-agent → /double-agent?workflow=X is a same-route client navigation,
 * so React would keep the previous builder (its transcript, build state and
 * app). Remount whenever the URL points somewhere the builder isn't: a bare
 * URL (the "new app" entry points) or a different workflow/session.
 */
function BuilderRoot() {
  const searchParams = useSearchParams();
  const target = `${searchParams.get('workflow') ?? ''}|${searchParams.get('session') ?? ''}`;
  const [generation, setGeneration] = useState(0);
  const [lastTarget, setLastTarget] = useState(target);
  if (target !== lastTarget) {
    setLastTarget(target);
    const url = { workflow: searchParams.get('workflow'), session: searchParams.get('session') };
    const ownUpdate =
      (url.workflow === null || url.workflow === shownIdentity.workflow) &&
      (url.session === null || url.session === shownIdentity.session) &&
      (url.workflow !== null || url.session !== null);
    if (!ownUpdate) setGeneration((g) => g + 1);
  }
  return <Builder key={generation} />;
}

interface WorkflowMeta {
  id: string;
  name: string;
  description: string | null;
}

function Builder() {
  const searchParams = useSearchParams();
  const [workflowId, setWorkflowId] = useState<string | null>(searchParams.get('workflow'));
  const [workflow, setWorkflow] = useState<WorkflowMeta | null>(null);
  const [mobileView, setMobileView] = useState<'chat' | 'preview'>('chat');
  const app = useWorkflowApp(workflowId);
  const { refresh } = app;
  // Drives the build view over the preview while the builder works.
  const [build, dispatchBuild] = useReducer(reduceBuildActivity, initialBuildActivity);

  // Bumped to re-fetch name/description after the builder calls update_workflow.
  const [metaVersion, setMetaVersion] = useState(0);

  useEffect(() => {
    if (!workflowId) return;
    let cancelled = false;
    fetch(`/api/workflows/${workflowId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.workflow) return;
        const wf = data.workflow;
        setWorkflow({ id: wf.id, name: wf.name, description: wf.description });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [workflowId, metaVersion]);

  // Files from the latest write, so "Rendering" can be held until they've typed out.
  const lastWriteRef = useRef<Array<{ contents: string }>>([]);

  const onToolResult = useCallback(
    ({ toolName, result, isError }: BuilderToolEvent) => {
      dispatchBuild({ type: 'tool_result', toolName, isError });
      if (isError) return;
      if (toolName === 'create_workflow') {
        const id = (result as { workflow_id?: string })?.workflow_id;
        if (id) {
          setWorkflowId(id);
        }
      } else if (toolName === 'write_app_files') {
        // Hold "Rendering components" until the files have synced, Vite has
        // hot-swapped them in, and the code view has finished typing them.
        const hold = Math.max(1200, estimateTypingMs(lastWriteRef.current));
        void refresh().finally(() => setTimeout(() => dispatchBuild({ type: 'rendered' }), hold));
      } else if (['save_app_query', 'delete_app_query'].includes(toolName)) {
        void refresh();
      } else if (toolName === 'update_workflow') {
        setMetaVersion((v) => v + 1);
      }
    },
    [refresh],
  );

  const chat = useBuilderChat({
    workflowId,
    onToolResult,
    onToolUse: ({ toolName, input }) => {
      if (toolName === 'write_app_files' && Array.isArray(input?.files)) {
        lastWriteRef.current = (input.files as Array<{ contents?: unknown }>).map((f) => ({ contents: String(f.contents ?? '') }));
      }
      dispatchBuild({ type: 'tool_use', toolName, input });
    },
    onRunStart: () => dispatchBuild({ type: 'start' }),
    onRunEnd: () => {
      dispatchBuild({ type: 'end' });
      // The builder has no session stream: pick up plan edits made meanwhile.
      void planRef.current?.reload();
    },
    // usePlan needs the session id this hook returns, so it is reached through a ref.
    onPlan: (next) => planRef.current?.applyPlan(next),
  });
  const planState = usePlan(chat.sessionId);
  const planRef = useRef<typeof planState | null>(null);
  useEffect(() => {
    planRef.current = planState;
  }, [planState]);
  const started = chat.messages.length > 0 || !!workflowId;
  const planMessageIds = useMemo(() => messageLinkTargets(chat.messages), [chat.messages]);

  // Keep the URL reloadable: ?workflow=…&session=… restores the transcript and
  // re-attaches to a build that's still running (see useBuilderChat.resume).
  const { resume, sessionId: chatSessionId } = chat;
  const [resumeFrom] = useState(() => searchParams.get('session'));
  useEffect(() => {
    if (resumeFrom) void resume(resumeFrom);
  }, [resumeFrom, resume]);
  useEffect(() => {
    shownIdentity = { workflow: workflowId, session: chatSessionId ?? null };
    if (!chatSessionId && !workflowId) return;
    const params = new URLSearchParams();
    if (workflowId) params.set('workflow', workflowId);
    if (chatSessionId) params.set('session', chatSessionId);
    const next = `/double-agent?${params}`;
    if (next !== `${location.pathname}${location.search}`) window.history.replaceState(null, '', next);
  }, [workflowId, chatSessionId]);

  const send = (text: string) => {
    setMobileView('chat');
    void chat.sendMessage(text);
  };

  const fixErrors = (report: string) =>
    send(`The live preview is showing these errors. Read the affected files, fix the root cause, and keep the design intact:\n\n\`\`\`\n${report}\n\`\`\``);

  if (!started) {
    return (
      <AppShell>
        <Hero onSend={send} app={app} />
      </AppShell>
    );
  }

  const headerActions = (
    <div className="flex items-center gap-1.5">
      <div className="flex rounded-lg bg-muted p-[3px] lg:hidden">
        {(['chat', 'preview'] as const).map((v) => (
          <button
            key={v}
            onClick={() => setMobileView(v)}
            className={cn('rounded-md px-2 py-1 text-xs capitalize', mobileView === v ? 'bg-background shadow-sm font-medium' : 'text-foreground/60')}
          >
            {v}
          </button>
        ))}
      </div>
      <Link href="/workflows">
        <Button variant="ghost" size="sm">My Apps</Button>
      </Link>
    </div>
  );

  return (
    <AppShell headerProps={{ actions: headerActions }}>
      <div className="flex min-h-0 flex-1">
        {/* Chat */}
        <div
          className={cn(
            'flex min-h-0 w-full flex-col border-r lg:w-[420px] lg:shrink-0 xl:w-[460px]',
            mobileView === 'preview' && 'hidden lg:flex',
          )}
        >
          {/* Same header treatment as the workflow chat page. */}
          <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2.5">
            <span className="truncate text-sm font-medium">{workflow?.name ?? 'New app'}</span>
          </header>
          {planState.plan && (
            <PlanPanel plan={planState.plan} canEdit={planState.canEdit} onSave={planState.save} messageIds={planMessageIds} compact />
          )}
          <ChatPanel
            messages={chat.messages}
            isLoading={chat.isLoading}
            isQueued={chat.isQueued}
            error={chat.error}
            onSend={(content) => send(content)}
            onStop={chat.stop}
            className="flex-1"
            enableCollaboration={false}
            sessionId={chat.sessionId}
            members={[]}
            isOwner
            canEdit
            canDownload
            inputPlaceholder={workflow ? `Change ${workflow.name}…` : 'Describe the app you want…'}
            emptyState={<EditEmptyState name={workflow?.name} onPick={send} />}
          />
        </div>

        {/* Workbench */}
        <div className={cn('min-h-0 min-w-0 flex-1', mobileView === 'chat' && 'hidden lg:block')}>
          <Workbench
            app={app}
            workflow={workflow}
            build={build}
            onFixErrors={fixErrors}
            // A viewer-style question is not a change request: never send it to
            // the builder. Open the app's own chat in a new tab instead — the
            // session the app's asks ran in, when there is one.
            onOpenChat={(_q, sessionUrl) => {
              const url = sessionUrl ?? (workflowId ? `/workflows/${workflowId}?view=chat` : null);
              if (url) window.open(url, '_blank', 'noopener');
            }}
            actions={
              workflow && (
                <>
                  <ShareAppButton workflowId={workflow.id} name={workflow.name} />
                  <Link href={`/workflows/${workflow.id}?view=chat`}>
                    <Button variant="ghost" size="sm">
                      <MessageSquare /> Chat
                    </Button>
                  </Link>
                  <Link href={`/workflows/${workflow.id}?view=app`}>
                    <Button variant="outline" size="sm">
                      Open app <ArrowUpRight />
                    </Button>
                  </Link>
                </>
              )
            }
          />
        </div>
      </div>
    </AppShell>
  );
}

/**
 * Mirrors the home page (LandingSearchBox + "Explore dashboards" strip) so the
 * builder reads as part of query.new, not a separate product.
 */
function Hero({ onSend, app }: { onSend: (text: string) => void; app: ReturnType<typeof useWorkflowApp> }) {
  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-y-auto">
      <div className="flex flex-1 items-center justify-center py-10">
        <div className="mx-auto flex w-full max-w-4xl flex-col items-center gap-3 px-4">
          <div className="text-center">
            <h1 className="text-3xl font-semibold tracking-tight">What story does your data tell?</h1>
            {/* As wide as the prompt's text: the composer's 820px column less
                its 34px padding and 1px border on each side (Composer.tsx). */}
            <p className="mx-auto mt-2 max-w-[750px] text-base text-muted-foreground">
              Describe what you want to show your team. The builder turns it into a live, interactive data story on the
              warehouse — every number up to date.
            </p>
          </div>
          <div className="w-full">
            <InputArea onSend={(m) => onSend(m)} placeholder="e.g. Tell the story of how our Q3 campaigns performed..." />
          </div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5" />
            Sandbox
            <StatusPill state={app.runtime} />
          </div>
        </div>
      </div>
      <div className="shrink-0 pb-6">
        <div className="w-full px-6">
          <h2 className="mb-4 text-lg font-semibold">Start from a story</h2>
          <div className="flex gap-4 overflow-x-auto pb-4 scrollbar-thin">
            {STARTERS.map((s) => (
              // Row stretches every card to the tallest; the blurb reserves two
              // lines so one-line blurbs don't make shorter tiles.
              <button key={s.title} onClick={() => onSend(s.prompt)} className="group flex w-64 flex-shrink-0 text-left">
                <div className="flex w-full flex-col overflow-hidden rounded-lg border bg-card transition-colors hover:border-foreground/30">
                  <div className="flex aspect-[16/9] items-center justify-center bg-muted text-muted-foreground/50">
                    <s.icon className="h-10 w-10" />
                  </div>
                  <div className="space-y-1 p-4">
                    <h3 className="truncate font-medium">{s.title}</h3>
                    <p className="line-clamp-2 min-h-10 text-sm text-muted-foreground">{s.blurb}</p>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function EditEmptyState({ name, onPick }: { name?: string; onPick: (text: string) => void }) {
  const ideas = [
    'Add a date range control that drives every chart',
    'Add an ask-the-analyst panel grounded in what’s on screen',
    'Polish it: tighter spacing, better empty and loading states',
    'Add a drill-down: clicking a row opens a detail view',
  ];
  return (
    <div className="space-y-4 px-4 text-center">
      <h2 className="text-2xl font-semibold text-foreground">{name ?? 'Your app'}</h2>
      <p className="mx-auto max-w-md text-muted-foreground">Tell the builder what to change. The preview updates as it works.</p>
      <div className="flex flex-wrap justify-center gap-2 pt-4">
        {ideas.map((i) => (
          <SuggestionChip key={i} text={i} onClick={onPick} />
        ))}
      </div>
    </div>
  );
}
