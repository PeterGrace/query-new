'use client';

import { useMemo, useState } from 'react';
import { Laptop, RotateCw, ShieldCheck, Smartphone, Tablet, Wand2, X, Bug } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { SegmentedTabs } from './SegmentedTabs';
import { cn } from '@/lib/utils';
import { BootProgress } from './BootProgress';
import { BuildOverlay } from './BuildOverlay';
import type { BuildActivity } from '@/lib/workflow-app/build-activity';
import { usePreviewBridge } from './usePreviewBridge';
import type { WorkflowApp } from '@/hooks/useWorkflowApp';
import { useBranding } from '@/hooks/useBranding';

type Device = 'desktop' | 'tablet' | 'mobile';
const DEVICE_WIDTH: Record<Device, string> = { desktop: '100%', tablet: '820px', mobile: '390px' };

export interface PreviewPaneProps {
  app: WorkflowApp;
  workflow: { id: string; name: string; description: string | null } | null;
  build?: BuildActivity;
  /** Shown on the error bar; the builder sends the errors back to the agent. */
  onFixErrors?: (report: string) => void;
  onOpenChat?: (question: string, sessionUrl: string | null) => void;
  /** Hide the faux browser chrome (full-bleed viewer mode). */
  chrome?: boolean;
}

export function PreviewPane({ app, workflow, build, onFixErrors, onOpenChat, chrome = true }: PreviewPaneProps) {
  const { runtime } = app;
  const [iframe, setIframe] = useState<HTMLIFrameElement | null>(null);
  const { productName } = useBranding();
  const [device, setDevice] = useState<Device>('desktop');
  const [reloadKey, setReloadKey] = useState(0);
  const [errorsOpen, setErrorsOpen] = useState(false);

  const building = !!build?.active;
  const appPaths = useMemo(() => Object.keys(app.files).sort(), [app.files]);
  const { reportHealth } = app;
  const pendingAsk = usePreviewBridge({
    iframe,
    previewUrl: runtime.url,
    workflowId: app.workflowId,
    workflow,
    queries: app.queries,
    building,
    files: appPaths,
    revision: runtime.revision,
    onHealth: reportHealth,
    saveThumbnail: app.canEdit && !!app.workflowId,
    onOpenChat,
  });

  const ready = runtime.status === 'ready' && runtime.url;
  // The page itself exists once App.tsx does; lib.ts alone renders nothing new.
  const hasApp = Boolean(app.files['src/App.tsx']);
  const errors = runtime.errors;

  const report = () =>
    errors
      .map((e) => `[${e.kind}] ${e.message}`)
      .join('\n\n')
      .slice(0, 6000);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {pendingAsk && (
        <AlertDialog open onOpenChange={(open) => !open && pendingAsk.decide(false)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Allow this app to ask the agent?</AlertDialogTitle>
              <AlertDialogDescription>
                This runs as you. The app will receive the answer, which may include your saved memories. Workflow runs cannot change your memories.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-sm">{pendingAsk.question}</pre>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => pendingAsk.decide(false)}>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => pendingAsk.decide(true)}>Allow once</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {chrome && (
        <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
          <Badge variant="outline" className="gap-1 font-normal text-muted-foreground" title={`Runs in a WebContainer on its own origin — no access to your ${productName} session`}>
            <ShieldCheck /> Sandboxed
          </Badge>
          {/* Re-keyed on every file sync: a one-shot "updated" fade. */}
          {runtime.revision > 1 && (
            <span key={runtime.revision} className="text-xs text-muted-foreground animate-out fade-out fill-mode-forwards delay-1000 duration-700">
              Updated
            </span>
          )}
          <div className="ml-auto flex items-center gap-1">
            <SegmentedTabs
              value={device}
              onChange={setDevice}
              items={[
                { id: 'desktop', label: '', icon: Laptop, title: 'Desktop' },
                { id: 'tablet', label: '', icon: Tablet, title: 'Tablet' },
                { id: 'mobile', label: '', icon: Smartphone, title: 'Mobile' },
              ]}
            />
            <Button variant="ghost" size="icon-sm" onClick={() => setReloadKey((k) => k + 1)} title="Reload preview">
              <RotateCw />
            </Button>
          </div>
        </div>
      )}

      <div className={cn('relative flex min-h-0 flex-1 justify-center overflow-auto', device !== 'desktop' && 'bg-muted/50 py-4')}>
        <div
          className={cn('relative h-full transition-[width] duration-300', device !== 'desktop' && 'overflow-hidden rounded-xl border shadow-sm')}
          style={{ width: DEVICE_WIDTH[device], maxWidth: '100%' }}
        >
          {runtime.url && (
            <iframe
              key={reloadKey}
              ref={setIframe}
              src={runtime.url}
              title="Workflow app preview"
              className="size-full border-0 bg-background"
              // The app is LLM-authored: no top navigation, popups only by user gesture.
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
              allow="clipboard-write"
            />
          )}
          {!ready && !(build?.active && !hasApp) && <BootProgress state={runtime} onRetry={app.restart} />}
          {build && <BuildOverlay build={build} hasApp={hasApp} runtime={runtime} />}
        </div>
      </div>

      {/* Mid-build errors are expected (placeholders, half-written imports); judge the app once it's done. */}
      {errors.length > 0 && ready && !build?.active && (
        <div className="border-t bg-destructive/5">
          <div className="flex items-center gap-2 px-3 py-2 text-sm">
            <Bug className="size-4 shrink-0 text-destructive" />
            <button onClick={() => setErrorsOpen((o) => !o)} className="min-w-0 flex-1 truncate text-left">
              <span className="font-medium text-destructive">
                {errors.length} {errors.length === 1 ? 'error' : 'errors'} in preview
              </span>
              <span className="ml-2 text-muted-foreground">{errors[errors.length - 1].message.split('\n')[0]}</span>
            </button>
            {onFixErrors && (
              <Button
                size="xs"
                onClick={() => {
                  onFixErrors(report());
                  app.clearErrors();
                }}
              >
                <Wand2 /> Fix with AI
              </Button>
            )}
            <Button variant="ghost" size="icon-xs" onClick={app.clearErrors} title="Dismiss">
              <X />
            </Button>
          </div>
          {errorsOpen && (
            <pre className="max-h-48 overflow-auto border-t px-3 py-2 font-mono text-[11px] leading-relaxed text-muted-foreground whitespace-pre-wrap">
              {report()}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
