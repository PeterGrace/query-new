'use client';

import { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { ChatPanel } from '@/components/chat/ChatPanel';
import { useChat } from '@/hooks/useChat';
import { usePlan } from '@/hooks/usePlan';
import { PlanPanel, messageLinkTargets } from '@/components/chat/PlanPanel';
import { ActiveDocument } from '@/types';
import { ArrowRightLeft } from 'lucide-react';
import { switchToChat } from '@/lib/switch-to-chat';
import { toast } from 'sonner';
import { CertificationReviewCard } from './CertificationReviewCard';

interface DashboardChatSidebarProps {
  sessionId: string;
  dashboardId: string;
  widgetCount: number;
  onWidgetChange?: () => void;
  initialPrompt?: string;
  /** Carried from the homepage composer through the pending-prompt hop. */
  initialNotifyOnComplete?: boolean;
  /** The homepage composer's Sources picks, carried the same way; none = every connection. */
  initialConnectionIds?: string[];
  onInitialPromptConsumed?: () => void;
  /**
   * Set by the header's Certify button (which also opens this sidebar). The
   * sidebar starts the review and hands it back via onCertifyRequestConsumed,
   * the same one-shot handoff as initialPrompt.
   */
  certifyRequested?: boolean;
  onCertifyRequestConsumed?: () => void;
  /** The dashboard row may have changed (certified, or certification revoked by an edit). */
  onDashboardChange?: () => void;
  /** Whether a run is going or queued in this chat (the header disables Certify meanwhile). */
  onBusyChange?: (busy: boolean) => void;
  /** Changes whenever the dashboard or its widgets change on the page; re-checks a pending Certify. */
  dashboardRevision?: unknown;
}

function LoadingSpinner({ className }: { className?: string }) {
  return (
    <svg
      className={`animate-spin ${className ?? ''}`}
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
      />
    </svg>
  );
}

export function DashboardChatSidebar({
  sessionId,
  dashboardId,
  widgetCount,
  onWidgetChange,
  initialPrompt,
  initialNotifyOnComplete,
  initialConnectionIds,
  onInitialPromptConsumed,
  certifyRequested = false,
  onCertifyRequestConsumed,
  onDashboardChange,
  onBusyChange,
  dashboardRevision,
}: DashboardChatSidebarProps) {
  const hasSentRef = useRef(false);
  const certifyStartedRef = useRef(false);
  const [inputDraft, setInputDraft] = useState<{ text: string; nonce: number } | undefined>(undefined);
  const { plan, canEdit: canEditPlan, applyPlan, reload: reloadPlan, save: savePlan } = usePlan(sessionId);

  const {
    messages,
    isLoading,
    isQueued,
    queueVersion,
    error,
    sendMessage,
    requestCertificationReview,
    stopGeneration,
    steerMessage,
    canSteer,
    members,
    canEdit,
    canDownload,
    deleteMessage,
    loadSession,
    connectionIds,
    setConnectionIds,
  } = useChat({
    initialSessionId: sessionId,
    dashboardId,
    onDocument: (_doc: ActiveDocument) => {
      onWidgetChange?.();
    },
    onPlan: applyPlan,
    onPlanStale: reloadPlan,
  });

  const planMessageIds = useMemo(() => messageLinkTargets(messages), [messages]);
  const router = useRouter();
  const [switching, setSwitching] = useState(false);

  const handleContinueInChat = async () => {
    if (switching) return;
    setSwitching(true);
    try {
      const firstUserMessage = messages.find((m) => m.role === 'user')?.content ?? null;
      const path = await switchToChat({ sessionId, dashboardId, widgetCount, firstUserMessage });
      router.push(path);
    } catch {
      toast.error('Could not switch — try again');
      setSwitching(false);
    }
  };

  // Load the conversation so far, as the chat page does. The one-shot sends
  // below wait for it: a load landing after a send would replace the optimistic
  // messages, and the run's stream would then append to an old reply.
  const [historyLoaded, setHistoryLoaded] = useState(false);
  // Once per session: loadSession's identity changes with every message.
  const loadSessionRef = useRef(loadSession);
  useEffect(() => { loadSessionRef.current = loadSession; }, [loadSession]);
  const loadedSessionRef = useRef<string | null>(null);
  useEffect(() => {
    if (loadedSessionRef.current === sessionId) return;
    loadedSessionRef.current = sessionId;
    void loadSessionRef.current(sessionId).finally(() => setHistoryLoaded(true));
  }, [sessionId]);

  // Start the review the header asked for. The ref guards a double effect run
  // before the parent has cleared the request.
  useEffect(() => {
    if (!historyLoaded) return;
    if (!certifyRequested) {
      certifyStartedRef.current = false;
      return;
    }
    if (certifyStartedRef.current) return;
    certifyStartedRef.current = true;
    onCertifyRequestConsumed?.();
    void requestCertificationReview();
  }, [historyLoaded, certifyRequested, onCertifyRequestConsumed, requestCertificationReview]);

  // A finished run can certify-gate the dashboard either way (a fix revokes
  // certification), so re-read the dashboard row when one ends.
  const wasLoadingRef = useRef(isLoading);
  useEffect(() => {
    if (wasLoadingRef.current && !isLoading) onDashboardChange?.();
    wasLoadingRef.current = isLoading;
  }, [isLoading, onDashboardChange]);

  useEffect(() => {
    onBusyChange?.(isLoading || isQueued);
  }, [isLoading, isQueued, onBusyChange]);

  // Unmounting (chat collapsed) drops what this sidebar knew; the server
  // guards Certify against a running review either way.
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  const applyPrompt = useCallback((text: string) => {
    setInputDraft({ text, nonce: Date.now() });
  }, []);

  const rerunReview = useCallback(() => {
    void requestCertificationReview();
  }, [requestCertificationReview]);

  const renderMessageFooter = useCallback(
    (message: { role: string; certificationReviewId?: string }) =>
      message.role === 'assistant' && message.certificationReviewId ? (
        <CertificationReviewCard
          dashboardId={dashboardId}
          reviewId={message.certificationReviewId}
          refreshKey={messages.length * 2 + (isLoading ? 1 : 0)}
          onApplyPrompt={applyPrompt}
          onRerun={rerunReview}
          onCertified={() => onDashboardChange?.()}
          busy={isLoading || isQueued}
          dashboardRevision={dashboardRevision}
        />
      ) : null,
    [dashboardId, messages.length, isLoading, isQueued, applyPrompt, rerunReview, onDashboardChange, dashboardRevision],
  );

  // Auto-send the initial prompt (carried from the homepage composer) once.
  useEffect(() => {
    if (!historyLoaded || !initialPrompt || hasSentRef.current) return;
    hasSentRef.current = true;
    // The picks become this chat's Sources (shown, and sent with later
    // messages); the first message takes them directly, as sendMessage still
    // holds the picks from before this render.
    const picked = initialConnectionIds && initialConnectionIds.length > 0 ? initialConnectionIds : undefined;
    if (picked) setConnectionIds(picked);
    sendMessage(initialPrompt, undefined, undefined, {
      notifyOnComplete: initialNotifyOnComplete,
      ...(picked ? { connectionIds: picked } : {}),
    });
    onInitialPromptConsumed?.();
  }, [historyLoaded, initialPrompt, initialNotifyOnComplete, initialConnectionIds, sendMessage, setConnectionIds, onInitialPromptConsumed]);

  return (
    <div className="flex flex-col h-full border-l bg-background">
      <div className="px-3 py-2 border-b flex items-center justify-between">
        <div className="min-w-0">
          <h2 className="text-sm font-medium">Dashboard Chat</h2>
          <p className="text-xs text-muted-foreground truncate">Tell me what to add or change</p>
        </div>
        <button
          onClick={handleContinueInChat}
          disabled={switching}
          aria-busy={switching}
          className="flex items-center gap-1 text-xs text-primary-text hover:underline disabled:opacity-50 shrink-0"
          title="Carry this conversation into chat mode"
        >
          {switching ? (
            <LoadingSpinner className="h-3 w-3" />
          ) : (
            <ArrowRightLeft className="h-3 w-3" />
          )}
          {switching ? 'Switching…' : 'Continue in chat'}
        </button>
      </div>
      {/* Charts here become widgets, so steps link only to their answers. */}
      {plan && <PlanPanel plan={plan} canEdit={canEditPlan && canEdit} onSave={savePlan} messageIds={planMessageIds} compact />}
      <div className="flex-1 min-h-0">
        <ChatPanel
          messages={messages}
          isLoading={isLoading}
          isQueued={isQueued}
          queueVersion={queueVersion}
          error={error}
          onSend={sendMessage}
          onStop={stopGeneration}
          onSteer={steerMessage}
          sources={{ value: connectionIds, onChange: setConnectionIds }}
          canSteer={canSteer}
          sessionId={sessionId}
          members={members}
          canEdit={canEdit}
          canDownload={canDownload}
          onDeleteMessage={deleteMessage}
          // A send before the history lands would be replaced by it.
          disabled={switching || !historyLoaded}
          inputPlaceholder={historyLoaded ? 'Add a chart, KPI, or table...' : 'Loading conversation…'}
          inputDraft={inputDraft}
          renderMessageFooter={renderMessageFooter}
          emptyState={!historyLoaded ? (
            <div className="flex items-center justify-center h-full text-muted-foreground">
              <LoadingSpinner className="h-4 w-4" />
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-muted-foreground space-y-3 px-4">
              <p className="text-sm text-center">
                Describe what you want on your dashboard and I&apos;ll build it.
              </p>
              <div className="text-xs space-y-1 text-muted-foreground/70">
                <p>&quot;Show monthly revenue as a line chart&quot;</p>
                <p>&quot;Add a KPI card for total active users&quot;</p>
                <p>&quot;Create a table of top 10 customers by spend&quot;</p>
              </div>
            </div>
          )}
        />
      </div>
    </div>
  );
}
