'use client';

import { useEffect, useState, useRef } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ChatPanel } from '@/components/chat/ChatPanel';
import { DocumentPanel } from '@/components/document/DocumentPanel';
import { AgentActivityPanel } from '@/components/chat/AgentActivityPanel';
import { useDocument } from '@/hooks/useDocument';
import { useChat } from '@/hooks/useChat';
import { Button } from '@/components/ui/button';
import { ActiveDocument, Artifact, ChartConfig, ImageAttachment, FileAttachment } from '@/types';
import { cn } from '@/lib/utils';
import { AppShell } from '@/components/layout/AppShell';
import { BackLink } from '@/components/layout/BackLink';
import { useIsMobile } from '@/hooks/useIsMobile';
import { WorkflowAppView } from '@/components/workbench/WorkflowAppView';
import { WorkflowChatList } from '@/components/apps/WorkflowChatList';
import { AppBookmarkButton } from '@/components/apps/AppBookmarkButton';

interface SessionSummary {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

interface WorkflowMeta {
  name: string;
  description: string | null;
  has_app?: boolean;
  role: string | null;
  is_bookmarked?: boolean;
}

export default function WorkflowChatSessionPage() {
  const params = useParams();
  const router = useRouter();
  const workflowId = params.id as string;
  const sessionId = params.sessionId as string;
  const searchParams = useSearchParams();
  // The URL decides what's shown: `?view=app` is the app, anything else the
  // chat. Chat links in the rail therefore always open the chat; "Open app"
  // links carry `?view=app`.
  const setView = (v: 'app' | 'chat') => router.replace(`/workflows/${workflowId}/${sessionId}?view=${v}`, { scroll: false });

  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [workflow, setWorkflow] = useState<WorkflowMeta | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const isMobile = useIsMobile();
  // Derived, not corrected-by-effect: the rail overlays the chat on a phone, so
  // it has to start closed there. `null` means the user hasn't touched the
  // toggle yet, so the default follows the viewport until they do.
  const [agentSidebarOverride, setAgentSidebarOverride] = useState<boolean | null>(null);
  const agentSidebarOpen = agentSidebarOverride ?? !isMobile;
  const [activityPanelOpen, setActivityPanelOpen] = useState(false);
  const metaLoaded = useRef(false);

  const { activeDocument, showDocument, closeDocument, resetDismissed } = useDocument();

  const {
    messages,
    isLoading,
    isQueued,
    queueVersion,
    error,
    sendMessage,
    stopGeneration,
    steerMessage,
    canSteer,
    loadSession,
    canEdit,
    canDownload,
    deleteMessage,
    members,
  } = useChat({
    initialSessionId: sessionId,
    workflowId,
    onDocument: (doc: ActiveDocument) => {
      const newArtifact: Artifact = {
        id: doc.artifactId || crypto.randomUUID(),
        session_id: sessionId,
        message_id: null,
        type: doc.type,
        title: doc.title || null,
        data: doc.data,
        created_at: new Date().toISOString(),
      };
      setArtifacts((prev) => {
        if (prev.some((a) => a.id === newArtifact.id)) return prev;
        return [...prev, newArtifact];
      });
      showDocument(doc);
    },
  });

  useEffect(() => {
    if (metaLoaded.current) return;
    metaLoaded.current = true;

    const fetchMeta = async () => {
      const [wfRes, sessRes] = await Promise.allSettled([
        fetch(`/api/workflows/${workflowId}`),
        fetch(`/api/workflows/${workflowId}/sessions`),
      ]);
      if (wfRes.status === 'fulfilled' && wfRes.value.ok) {
        const data = await wfRes.value.json();
        setWorkflow(data.workflow ?? null);
      }
      if (sessRes.status === 'fulfilled' && sessRes.value.ok) {
        const data = await sessRes.value.json();
        setSessions(data.sessions ?? []);
      }
    };

    fetchMeta();
    loadSession(sessionId);
  }, [workflowId, sessionId, loadSession]);

  // Derive live activity data from the streaming message
  const streamingMessage = isLoading ? messages[messages.length - 1] : null;
  const liveThinking = streamingMessage?.thinking;
  const liveActivities = streamingMessage?.toolActivities ?? [];

  // Auto-open activity panel when agent starts working
  useEffect(() => {
    if (isLoading) setActivityPanelOpen(true);
  }, [isLoading]);

  const handleNewChat = async () => {
    const res = await fetch(`/api/workflows/${workflowId}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (res.ok) {
      const data = await res.json();
      router.push(`/workflows/${workflowId}/${data.sessionId}`);
    }
  };

  const view = workflow?.has_app && searchParams.get('view') === 'app' ? 'app' : 'chat';

  // Titles are set server-side from the first message; re-read the list when
  // a reply finishes so a new chat's title shows up without a reload.
  // The chat list is re-read when a message is sent (the server names a new
  // chat from its first message right away; see handleSend) and when a reply
  // finishes (updated time and order).
  const refreshSessions = () => {
    fetch(`/api/workflows/${workflowId}/sessions`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data && setSessions(data.sessions ?? []))
      .catch(() => {});
  };
  const wasLoading = useRef(false);
  useEffect(() => {
    const finished = wasLoading.current && !isLoading;
    wasLoading.current = isLoading;
    if (!finished) return;
    let cancelled = false;
    fetch(`/api/workflows/${workflowId}/sessions`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setSessions(data.sessions ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isLoading, workflowId]);

  // Pre-fills the composer (openInChat from the app) without sending.
  const [inputDraft, setInputDraft] = useState<{ text: string; nonce: number } | undefined>();

  // Not on your own app: it's in My Apps already.
  const bookmarked = workflow && workflow.role !== 'owner' ? !!workflow.is_bookmarked : undefined;
  // One value for the app's header and the chat's, which swap on a view change.
  const onBookmarkChange = (_id: string, is_bookmarked: boolean) => setWorkflow((w) => (w ? { ...w, is_bookmarked } : w));

  const handleSend = (message: string, images?: ImageAttachment[], files?: FileAttachment[]) => {
    resetDismissed();
    closeDocument();
    setActivityPanelOpen(false);
    sendMessage(message, images, files);
    // The first message names the chat server-side; show it in the rail.
    setTimeout(refreshSessions, 1200);
  };

  return (
    <AppShell>
      <div className="relative flex flex-1 min-h-0 overflow-hidden">

        {/* Left sidebar — agent info + session list.
            Below md it overlays rather than sitting in flow: as a 224px column
            on a 375px screen it left the chat 151px wide, so messages and the
            composer were unusable the moment the page loaded. */}
        <div
          className={cn(
            'flex flex-col border-r bg-muted/30 transition-all duration-200 shrink-0',
            'max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-30 max-md:w-56 max-md:shadow-xl',
            agentSidebarOpen ? 'w-56' : 'w-0 overflow-hidden',
            // Same reasoning as the history panel: `isMobile` is false on the
            // server and first client render, so gating on it keeps a phone's
            // cold load from painting the rail over the chat.
            isMobile && agentSidebarOpen
              ? 'max-md:translate-x-0'
              : 'max-md:-translate-x-full',
          )}
        >
          {/* Agent identity */}
          <div className="px-3 py-3 border-b space-y-1">
            <BackLink href="/workflows">My Apps</BackLink>
            <p className="font-semibold text-sm truncate">{workflow?.name ?? '...'}</p>
            {workflow?.description && (
              <p className="text-xs text-muted-foreground line-clamp-2">{workflow.description}</p>
            )}
          </div>

          {/* New chat */}
          <div className="px-3 py-2 border-b">
            <Button size="sm" className="w-full text-xs" onClick={handleNewChat}>
              + New Chat
            </Button>
          </div>

          {/* Chats — open the chat, renameable, deletable */}
          <WorkflowChatList
            workflowId={workflowId}
            currentId={sessionId}
            chats={sessions}
            onRenamed={(id, title) => setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title } : s)))}
            onDeleted={(id) => {
              const rest = sessions.filter((s) => s.id !== id);
              setSessions(rest);
              if (id === sessionId) {
                if (rest[0]) router.push(`/workflows/${workflowId}/${rest[0].id}?view=chat`);
                else void handleNewChat();
              }
            }}
          />
        </div>

        {view === 'app' && workflow && (
          <WorkflowAppView
            workflow={{ id: workflowId, name: workflow.name, description: workflow.description }}
            canEdit={workflow.role === 'owner' || workflow.role === 'editor'}
            bookmarked={bookmarked}
            onBookmarkChange={onBookmarkChange}
            onShowChat={() => setView('chat')}
            onOpenChat={(question, sessionUrl) => {
              // Continue the conversation the app's asks ran in; otherwise
              // pre-fill the question here and let the viewer send it.
              if (sessionUrl) {
                router.push(sessionUrl);
                return;
              }
              setView('chat');
              setInputDraft((d) => ({ text: question, nonce: (d?.nonce ?? 0) + 1 }));
            }}
            leading={
              <button
                onClick={() => setAgentSidebarOverride(!agentSidebarOpen)}
                aria-label={agentSidebarOpen ? 'Hide agent sidebar' : 'Show agent sidebar'}
                className="text-muted-foreground hover:text-foreground p-1 rounded transition-colors"
              >
                <SidebarIcon className="h-4 w-4" />
              </button>
            }
          />
        )}

        {/* Main content — chat + optional document panel */}
        <div className={cn('relative flex flex-1 min-w-0 min-h-0', view === 'app' && 'hidden')}>
          {/* Chat column */}
          <div className={cn('flex flex-col flex-1 min-w-0 min-h-0', activeDocument && 'md:max-w-[50%]')}>
            <header className="flex items-center justify-between px-3 py-2.5 border-b shrink-0">
              <div className="flex items-center gap-2">
                {/* The only way to dismiss the overlay rail above, so it needs
                    a real hit box rather than a 24px square. */}
                <button
                  onClick={() => setAgentSidebarOverride(!agentSidebarOpen)}
                  aria-label={agentSidebarOpen ? 'Hide agent sidebar' : 'Show agent sidebar'}
                  aria-expanded={agentSidebarOpen}
                  className="text-muted-foreground hover:text-foreground p-2.5 -m-1 md:p-1 md:m-0 rounded transition-colors"
                >
                  <SidebarIcon className="h-4 w-4" />
                </button>
                <span className="text-sm font-medium truncate">{workflow?.name ?? 'Chat'}</span>
              </div>
              <div className="flex items-center gap-2">
                {bookmarked !== undefined && <AppBookmarkButton appId={workflowId} initial={bookmarked} onChange={onBookmarkChange} />}
                {workflow?.has_app && (
                  <Button variant="outline" size="sm" className="text-xs" onClick={() => setView('app')}>
                    Open app
                  </Button>
                )}
                {/* Re-open activity panel */}
                {!activityPanelOpen && liveActivities.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setActivityPanelOpen(true)}
                    className="text-xs gap-1.5"
                  >
                    {isLoading ? (
                      <span className="relative flex h-1.5 w-1.5">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
                        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-blue-500" />
                      </span>
                    ) : (
                      <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
                    )}
                    Activity
                  </Button>
                )}
                {artifacts.length > 0 && !activeDocument && !isLoading && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setActivityPanelOpen(false);
                      const last = artifacts[artifacts.length - 1];
                      showDocument(
                        {
                          type: last.type,
                          data: last.data,
                          title: last.title || (last.data as ChartConfig).title,
                          artifactId: last.id,
                        },
                        { force: true },
                      );
                    }}
                    className="text-xs"
                  >
                    {artifacts.length} {artifacts.length === 1 ? 'Artifact' : 'Artifacts'}
                  </Button>
                )}
              </div>
            </header>

            <ChatPanel
              messages={messages}
              isLoading={isLoading}
              isQueued={isQueued}
              queueVersion={queueVersion}
              error={error}
              onSend={handleSend}
              inputDraft={inputDraft}
              // No Sources picker: a saved workflow's runs keep every connection (zidane/run.ts), so picks would do nothing.
              onStop={stopGeneration}
              onSteer={steerMessage}
              canSteer={canSteer}
              className="flex-1"
              enableCollaboration={false}
              sessionId={sessionId}
              // From the chat list, which re-reads titles and applies renames.
              title={sessions.find((s) => s.id === sessionId)?.title}
              members={members}
              isOwner={true}
              canEdit={canEdit}
              canDownload={canDownload}
              onDeleteMessage={deleteMessage}
              inputPlaceholder={workflow ? `Ask ${workflow.name}...` : undefined}
              emptyState={
                workflow ? (
                  <AgentEmptyState
                    name={workflow.name}
                    description={workflow.description}
                    onSend={handleSend}
                  />
                ) : undefined
              }
            />
          </div>

          {/* Activity panel — shows while agent is working */}
          {activityPanelOpen && (isLoading || liveActivities.length > 0) && (
            <AgentActivityPanel
              isLoading={isLoading}
              thinking={liveThinking}
              toolActivities={liveActivities}
              onClose={() => setActivityPanelOpen(false)}
              className="w-full md:w-2/5 absolute md:relative inset-0 md:inset-auto z-10 md:z-auto"
            />
          )}

          {/* Document panel — pops in from the right when not loading */}
          {activeDocument && !isLoading && !activityPanelOpen && (
            <div className="w-full md:w-1/2 absolute md:relative inset-0 md:inset-auto z-10 md:z-auto flex flex-col border-l-0 md:border-l bg-background">
              <header className="flex items-center justify-between px-4 py-3 border-b shrink-0">
                <div className="flex items-center gap-2 overflow-x-auto min-w-0">
                  {artifacts.map((artifact, index) => (
                    <button
                      key={artifact.id}
                      onClick={() =>
                        showDocument(
                          {
                            type: artifact.type,
                            data: artifact.data,
                            title: artifact.title || (artifact.data as ChartConfig).title,
                            artifactId: artifact.id,
                          },
                          { force: true },
                        )
                      }
                      className={cn(
                        'flex items-center gap-2 px-2 py-1 rounded-md text-left transition-colors whitespace-nowrap text-sm',
                        activeDocument?.artifactId === artifact.id
                          ? 'bg-neutral-100 dark:bg-neutral-800'
                          : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/50',
                      )}
                    >
                      {artifact.title || `Artifact ${index + 1}`}
                    </button>
                  ))}
                </div>
                <Button variant="ghost" size="icon" onClick={closeDocument} className="shrink-0">
                  <CloseIcon className="h-4 w-4" />
                </Button>
              </header>
              <DocumentPanel
                document={activeDocument}
                onClose={closeDocument}
                className="flex-1 border-l-0"
                hideHeader
                artifactId={activeDocument.artifactId}
              />
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}

function AgentEmptyState({
  name,
  description,
  onSend,
}: {
  name: string;
  description: string | null;
  onSend: (msg: string) => void;
}) {
  // Generate simple example prompts from the agent name/description
  const suggestions = deriveExamplePrompts(name, description);

  return (
    <div className="text-center space-y-4 px-6 max-w-lg mx-auto">
      <div className="text-3xl">🤖</div>
      <h2 className="text-xl font-semibold">{name}</h2>
      {description && (
        <p className="text-muted-foreground text-sm leading-relaxed">{description}</p>
      )}
      {suggestions.length > 0 && (
        <div className="flex flex-col gap-2 pt-2">
          {suggestions.map((s) => (
            <button
              key={s}
              onClick={() => onSend(s)}
              className="text-left px-4 py-2.5 rounded-lg border text-sm hover:bg-muted transition-colors"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function deriveExamplePrompts(name: string, description: string | null): string[] {
  const combined = `${name} ${description ?? ''}`.toLowerCase();

  if (combined.includes('email') || combined.includes('scrape') || combined.includes('website')) {
    return [
      'Scrape https://example.com and find all email addresses',
      'Find emails on the contact page of https://stripe.com',
    ];
  }
  if (combined.includes('sales') || combined.includes('crm') || combined.includes('revenue')) {
    return [
      'Show me the top 10 accounts by revenue this quarter',
      'Which deals closed in the last 30 days?',
    ];
  }
  if (combined.includes('finance') || combined.includes('invoice') || combined.includes('payment')) {
    return [
      'Summarize invoices due this month',
      'Show overdue payments by customer',
    ];
  }
  if (combined.includes('code') || combined.includes('github') || combined.includes('pull request')) {
    return [
      'Summarize open pull requests',
      'Show me the most active contributors this week',
    ];
  }
  // Generic fallback
  return [
    `What can you help me with?`,
    `Show me a summary of recent activity`,
  ];
}

function SidebarIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M9 3v18" />
    </svg>
  );
}

function CloseIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}
