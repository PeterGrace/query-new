'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { Workflow } from '@/types';
import { AppShell } from '@/components/layout/AppShell';
import { BackLink } from '@/components/layout/BackLink';
import { ShareAppButton, describeVisibility } from '@/components/apps/ShareAppDialog';
import { AppBookmarkButton } from '@/components/apps/AppBookmarkButton';
import { useBranding } from '@/hooks/useBranding';
import { companyAudience } from '@/lib/org-config/branding';
import { formatDate } from '@/lib/format-date';

interface SessionSummary {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

type WorkflowDetail = Workflow;

export default function WorkflowDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const branding = useBranding();
  const workflowId = params.id as string;
  const isEditing = searchParams.get('edit') === '1';

  const [workflow, setWorkflow] = useState<WorkflowDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);

  // Edit state
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editSystemPrompt, setEditSystemPrompt] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/workflows/${workflowId}`);
        if (!res.ok) throw new Error('Not found');
        const data = await res.json();
        setWorkflow(data.workflow);
        setEditName(data.workflow.name);
        setEditDescription(data.workflow.description ?? '');
        setEditSystemPrompt(data.workflow.system_prompt);

        const sessRes = await fetch(`/api/workflows/${workflowId}/sessions`);
        if (sessRes.ok) {
          const sessData = await sessRes.json();
          const list: SessionSummary[] = sessData.sessions ?? [];
          setSessions(list);
          // "Open app" with no chat yet: make the session the app view needs and go
          // straight there, instead of stopping on this page for a second click.
          if (list.length === 0 && searchParams.get('view') === 'app' && data.workflow.has_app) {
            const created = await fetch(`/api/workflows/${workflowId}/sessions`, { method: 'POST' });
            if (created.ok) {
              const { sessionId } = await created.json();
              router.replace(`/workflows/${workflowId}/${sessionId}?view=app`);
              return;
            }
          }
          // Auto-redirect to most recent session (sorted by updatedAt desc)
          if (list.length > 0 && !searchParams.get('edit')) {
            const view = searchParams.get('view');
            router.replace(`/workflows/${workflowId}/${list[0].id}${view ? `?view=${view}` : ''}`);
            return;
          }
        }
      } catch {
        // ignore
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [workflowId]);

  const handleStartChat = async (view: 'app' | 'chat' = 'chat') => {
    setStarting(true);
    try {
      const res = await fetch(`/api/workflows/${workflowId}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      router.push(`/workflows/${workflowId}/${data.sessionId}?view=${view}`);
    } catch {
      setStarting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await fetch(`/api/workflows/${workflowId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName,
          description: editDescription,
          system_prompt: editSystemPrompt,
        }),
      });
      router.push(`/workflows/${workflowId}`);
    } catch {
      // ignore
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <div className="flex-1 flex items-center justify-center">
          <p className="text-muted-foreground">Loading...</p>
        </div>
      </AppShell>
    );
  }

  if (!workflow) {
    return (
      <AppShell>
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <p className="text-muted-foreground mb-4">Workflow not found</p>
            <Link href="/workflows"><Button>Back to My Apps</Button></Link>
          </div>
        </div>
      </AppShell>
    );
  }

  const canEdit = workflow.role === 'owner' || workflow.role === 'editor';

  if (isEditing && canEdit) {
    return (
      <AppShell>
        <div className="scrollbar-stable flex-1 overflow-y-auto overflow-x-hidden">
          <div className="max-w-2xl mx-auto p-6 space-y-6">
            <h1 className="text-lg font-semibold">Edit Agent</h1>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Name</label>
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full border rounded px-3 py-2.5 md:py-2 text-base sm:text-sm bg-background"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Description</label>
                <input
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full border rounded px-3 py-2.5 md:py-2 text-base sm:text-sm bg-background"
                  placeholder="Optional description"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">System Prompt</label>
                <textarea
                  value={editSystemPrompt}
                  onChange={(e) => setEditSystemPrompt(e.target.value)}
                  rows={12}
                  className="w-full border rounded px-3 py-2 text-base sm:text-sm bg-background font-mono resize-y"
                />
              </div>
              {/* Who can open the app (visibility) and who can edit it are both set in Share. */}
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2.5">
                <p className="text-sm text-muted-foreground">
                  {describeVisibility(workflow.visibility, companyAudience(branding)).detail} Only you and people you invite can edit it.
                </p>
                <ShareAppButton
                  workflowId={workflowId}
                  name={editName || workflow.name}
                  onVisibilityChange={(visibility) => setWorkflow((w) => (w ? { ...w, visibility } : w))}
                />
              </div>
              <div className="flex gap-2">
                <Button onClick={handleSave} disabled={saving}>
                  {saving ? 'Saving...' : 'Save Changes'}
                </Button>
                <Link href={`/workflows/${workflowId}`}>
                  <Button variant="outline">Cancel</Button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      headerProps={{
        actions: (
          <>
            {/* Where a link someone sent first lands: keep it from here too. */}
            {workflow.role !== 'owner' && <AppBookmarkButton appId={workflowId} initial={!!workflow.is_bookmarked} />}
            {canEdit && (
              <Link href={`/workflows/${workflowId}?edit=1`}>
                <Button variant="ghost" size="sm">Edit</Button>
              </Link>
            )}
          </>
        ),
      }}
    >
      <div className="scrollbar-stable flex-1 overflow-y-auto overflow-x-hidden">
        <div className="max-w-2xl w-full mx-auto px-4 py-6 md:py-12 space-y-10">
          <div className="space-y-3">
            <BackLink href="/workflows">My Apps</BackLink>
            <div className="flex items-center gap-2">
              <h1 className="text-3xl font-bold">{workflow.name}</h1>
            </div>
            {workflow.description && (
              <p className="text-muted-foreground text-lg">{workflow.description}</p>
            )}

            {/* Capability chips */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {workflow.allowed_tools.slice(0, 6).map((t) => (
                <span key={t} className="text-xs bg-muted px-2 py-0.5 rounded-full font-mono">
                  {t}
                </span>
              ))}
              {workflow.allowed_tools.length > 6 && (
                <span className="text-xs text-muted-foreground px-1">
                  +{workflow.allowed_tools.length - 6} more
                </span>
              )}
            </div>
          </div>

          {/* Primary CTA */}
          <div className="flex flex-col gap-2 sm:flex-row">
            {workflow.has_app && (
              <Button size="lg" onClick={() => handleStartChat('app')} disabled={starting} className="w-full sm:w-auto px-8">
                Open App
              </Button>
            )}
            <Button
              size="lg"
              variant={workflow.has_app ? 'outline' : 'default'}
              onClick={() => handleStartChat('chat')}
              disabled={starting}
              className="w-full sm:w-auto px-8"
            >
              {starting ? 'Starting...' : 'Start New Chat'}
            </Button>
            {canEdit && (
              <Link href={`/double-agent?workflow=${workflowId}`}>
                <Button size="lg" variant="ghost" className="w-full sm:w-auto">
                  {workflow.has_app ? 'Edit app' : 'Build an app'}
                </Button>
              </Link>
            )}
          </div>

          {/* Session history */}
          {sessions.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wide">Recent Chats</h2>
              <div className="space-y-1">
                {sessions.map((s) => (
                  <Link
                    key={s.id}
                    href={`/workflows/${workflowId}/${s.id}`}
                    className="flex items-center justify-between px-3 py-2.5 rounded-lg hover:bg-muted transition-colors group"
                  >
                    <span className="text-sm truncate">
                      {s.title ?? 'Untitled chat'}
                    </span>
                    <span className="text-xs text-muted-foreground shrink-0 ml-3">
                      {formatDate(s.updatedAt)}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
