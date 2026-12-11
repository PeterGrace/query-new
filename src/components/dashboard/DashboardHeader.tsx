'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Bookmark, RefreshCw, MessageSquare, MessageSquareOff, Share2, Globe, Lock, Copy, Users, History, Download, ShieldCheck, ShieldOff } from 'lucide-react';
import { CertificationLapse, CertificationStaleness, Dashboard, Label } from '@/types';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { CertifiedBadge } from './CertifiedBadge';
import { LabelPicker } from '@/components/labels/LabelPicker';
import { useBranding } from '@/hooks/useBranding';
import { useSidebar } from '@/hooks/useSidebar';
import { capitalize, orgAudience } from '@/lib/org-config/branding';
import { formatDate } from '@/lib/format-date';

interface DashboardHeaderProps {
  dashboard: Dashboard;
  isOwner: boolean;
  /** Owner, or anyone when the owner shared it with everyone. */
  canEdit: boolean;
  onTitleChange: (title: string) => void;
  onRefresh: () => void;
  /** False for a snapshot-only viewer (another org's public dashboard): refresh is off. */
  canRefresh?: boolean;
  refreshing?: boolean;
  lastRefreshedAt?: Date | null;
  onTogglePublic: () => void;
  /** Owner only: share edit access with everyone in the org. */
  onToggleOrgCanEdit: () => void;
  chatOpen: boolean;
  onToggleChat: () => void;
  onDuplicate?: () => void;
  duplicating?: boolean;
  onShowHistory?: () => void;
  onExport?: () => void;
  exporting?: boolean;
  onDashboardChange?: () => void;
  /** Owner only: start a certification review in the chat sidebar. */
  onRequestCertification?: () => void;
  /** A review needs at least one widget. */
  canRequestCertification?: boolean;
  /** A run is going or queued in the dashboard chat; a review would queue behind it. */
  certificationBusy?: boolean;
}

function describeLapse(lapse: CertificationLapse): string {
  const charts = lapse.changed_widgets + lapse.added_widgets + lapse.removed_widgets;
  const parts: string[] = [];
  if (charts > 0) parts.push(`${charts} chart${charts === 1 ? '' : 's'} changed`);
  if (lapse.title_changed) parts.push('title changed');
  if (parts.length === 0) parts.push('filters changed');
  return `${parts.join(', ')} since v${lapse.version_number}`;
}

/** Why a standing certification is stale, most pressing first; empty when it isn't. */
function stalenessReasons(staleness: CertificationStaleness | null | undefined): string[] {
  if (!staleness) return [];
  const reasons: string[] = [];
  if (staleness.recertify_due && staleness.recertify_due_at) {
    reasons.push(`Re-certification due since ${formatDate(staleness.recertify_due_at)}`);
  }
  if (staleness.edited) reasons.push(`Edited since certification: ${describeLapse(staleness.edited)}`);
  return reasons;
}

function formatRelativeTime(date: Date): string {
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ago`;
}

export function DashboardHeader({
  dashboard,
  isOwner,
  canEdit,
  onTitleChange,
  onRefresh,
  canRefresh = true,
  refreshing,
  lastRefreshedAt,
  onTogglePublic,
  onToggleOrgCanEdit,
  chatOpen,
  onToggleChat,
  onDuplicate,
  duplicating,
  onShowHistory,
  onExport,
  exporting,
  onDashboardChange,
  onRequestCertification,
  canRequestCertification = true,
  certificationBusy = false,
}: DashboardHeaderProps) {
  const audience = orgAudience(useBranding());
  const { signedIn } = useSidebar();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(dashboard.title);
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [bookmarked, setBookmarked] = useState(dashboard.is_bookmarked ?? false);
  const [bookmarkCount, setBookmarkCount] = useState(dashboard.bookmark_count ?? 0);
  const [bookmarking, setBookmarking] = useState(false);
  const [certifying, setCertifying] = useState(false);
  const [labels, setLabels] = useState<Label[]>(dashboard.labels ?? []);
  const staleReasons = dashboard.certified_by ? stalenessReasons(dashboard.certification_staleness) : [];

  const [refreshLabel, setRefreshLabel] = useState<string | null>(null);

  useEffect(() => {
    if (!lastRefreshedAt) { setRefreshLabel(null); return; }
    setRefreshLabel(formatRelativeTime(lastRefreshedAt));
    const timer = setInterval(() => {
      setRefreshLabel(formatRelativeTime(lastRefreshedAt));
    }, 15_000);
    return () => clearInterval(timer);
  }, [lastRefreshedAt]);

  useEffect(() => {
    setBookmarked(dashboard.is_bookmarked ?? false);
    setBookmarkCount(dashboard.bookmark_count ?? 0);
  }, [dashboard.is_bookmarked, dashboard.bookmark_count]);

  useEffect(() => {
    setLabels(dashboard.labels ?? []);
  }, [dashboard.labels]);

  useEffect(() => {
    fetch('/api/admin/status')
      .then((r) => r.json())
      .then((data) => setIsAdminUser(data.isAdmin === true))
      .catch(() => {});
  }, []);

  const handleSave = () => {
    setEditing(false);
    if (title.trim() && title !== dashboard.title) {
      onTitleChange(title.trim());
    }
  };

  const handleShare = () => {
    const url = `${window.location.origin}/dashboard/${dashboard.id}?chat=collapsed`;
    navigator.clipboard.writeText(url);
    toast.success('Dashboard link copied to clipboard');
  };

  const handleBookmark = useCallback(async () => {
    if (bookmarking) return;
    setBookmarking(true);

    const wasBookmarked = bookmarked;
    setBookmarked(!wasBookmarked);
    setBookmarkCount((c) => c + (wasBookmarked ? -1 : 1));

    try {
      const res = await fetch(`/api/dashboards/${dashboard.id}/bookmark`, {
        method: wasBookmarked ? 'DELETE' : 'POST',
      });
      if (!res.ok) throw new Error('Bookmark failed');
      const data = await res.json();
      setBookmarkCount(data.bookmark_count);
    } catch {
      setBookmarked(wasBookmarked);
      setBookmarkCount((c) => c + (wasBookmarked ? 1 : -1));
    } finally {
      setBookmarking(false);
    }
  }, [bookmarking, bookmarked, dashboard.id]);

  // Certifying goes through a review in the chat sidebar (the page wires
  // onRequestCertification); removing a certification is immediate.
  const handleUncertify = useCallback(async () => {
    if (certifying) return;
    if (!confirm('Remove certification from this dashboard?')) return;

    setCertifying(true);
    try {
      const res = await fetch(`/api/dashboards/${dashboard.id}/certify`, { method: 'DELETE' });
      if (!res.ok) throw new Error('uncertify failed');
      toast.success('Certification removed');
      onDashboardChange?.();
    } catch {
      toast.error('Could not remove certification');
    } finally {
      setCertifying(false);
    }
  }, [certifying, dashboard.id, onDashboardChange]);

  return (
    // The action cluster is ~465px of unshrinkable buttons, so at 375px the
    // row has to be allowed to wrap rather than run off the screen.
    <div className="flex flex-wrap items-center justify-between gap-y-2 px-3 sm:px-4 py-3 border-b bg-background">
      {/* A 16rem basis, not flex-1's 0: with the history rail beside it the
          row is ~712px at a 768px window, and from 0 the title shrank to
          nothing rather than the actions wrapping to their own line. */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-[1_1_16rem]">
        {/* A fixed parent, not router.back(): from a shared link or a new tab there is no history to go back to.
            Signed-out viewers of a public dashboard have no parent: /dashboard would send them to login. */}
        {signedIn && (
          <Button asChild variant="ghost" size="icon" className="h-9 w-9 md:h-8 md:w-8 shrink-0">
            <Link href="/dashboard" aria-label="Back to dashboards" title="Dashboards">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
        )}
        {canEdit && editing ? (
          <input
            className="text-base sm:text-lg font-semibold bg-transparent border-b border-foreground/30 outline-none px-1 w-full min-w-0"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={handleSave}
            onKeyDown={(e) => e.key === 'Enter' && handleSave()}
            autoFocus
          />
        ) : (
          <h1
            className={`text-base sm:text-lg font-semibold truncate min-w-0 ${canEdit ? 'cursor-pointer hover:text-muted-foreground transition-colors' : ''}`}
            title={dashboard.title}
            onClick={() => canEdit && setEditing(true)}
          >
            {dashboard.title}
          </h1>
        )}
        {dashboard.certified_by && (
          <CertifiedBadge certifiedAt={dashboard.certified_at} size="md" staleReasons={staleReasons} />
        )}
        {staleReasons.length > 0 && (
          <span
            className="hidden sm:inline text-xs text-amber-700 dark:text-amber-400 whitespace-nowrap"
            title={staleReasons.join('. ')}
          >
            {dashboard.certification_staleness?.recertify_due ? 'Re-certification due' : 'Edited since certification'}
          </span>
        )}
        {!dashboard.certified_by && isOwner && dashboard.certification_lapse && (
          <span
            className="hidden sm:inline text-xs text-muted-foreground whitespace-nowrap"
            title="An edit removed the certification. Certify reviews only what changed since the certified version."
          >
            Uncertified · {describeLapse(dashboard.certification_lapse)}
          </span>
        )}
        {dashboard.description && (
          <span className="text-sm text-muted-foreground hidden md:inline">
            {dashboard.description}
          </span>
        )}
        <LabelPicker
          target="dashboard"
          targetId={dashboard.id}
          labels={labels}
          onChange={setLabels}
          canEdit={isOwner || isAdminUser}
          className="hidden md:flex no-capture"
        />
      </div>

      {/* Wraps to its own line below the title on a phone, and left-aligns
          there so the overflow is scrollable. With `justify-end` the excess
          children spill past the START edge, which is outside the scrollable
          overflow region in LTR — scrollWidth equals clientWidth and
          scrollLeft is pinned at 0, so the first few controls are clipped off
          the left with no way to reach them. */}
      <div className="flex items-center gap-1 sm:gap-2 no-capture max-sm:w-full max-sm:justify-start overflow-x-auto">
        {bookmarkCount > 0 && (
          <span className="flex items-center gap-0.5 text-xs text-muted-foreground mr-1">
            <Bookmark className="h-3 w-3" />
            {bookmarkCount}
          </span>
        )}
        <Button
          variant="ghost"
          size="icon"
          onClick={handleBookmark}
          disabled={bookmarking}
          className="h-9 w-9 md:h-8 md:w-8"
          title={bookmarked ? 'Remove bookmark' : 'Bookmark this dashboard'}
        >
          <Bookmark className={cn('h-4 w-4', bookmarked && 'fill-current')} />
        </Button>
        {isOwner && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onTogglePublic}
            className="h-9 md:h-8 gap-1.5 text-xs"
            title={dashboard.is_public ? 'Dashboard is public — click to make private' : 'Dashboard is private — click to make public'}
          >
            {dashboard.is_public ? (
              <>
                <Globe className="h-3.5 w-3.5" />
                Public
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5" />
                Private
              </>
            )}
          </Button>
        )}
        {isOwner && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onToggleOrgCanEdit}
            className={cn('h-9 md:h-8 gap-1.5 text-xs', dashboard.org_can_edit && 'text-primary-text')}
            aria-pressed={dashboard.org_can_edit}
            title={
              dashboard.org_can_edit
                ? `${capitalize(audience)} can edit — click to make it owner-only`
                : `Only you can edit — click to let ${audience} edit (chat runs use the shared warehouse connection)`
            }
          >
            <Users className="h-3.5 w-3.5" />
            {dashboard.org_can_edit ? `${capitalize(audience)} can edit` : 'Only you edit'}
          </Button>
        )}
        <Button variant="ghost" size="icon" onClick={handleShare} className="h-9 w-9 md:h-8 md:w-8" title="Copy share link">
          <Share2 className="h-4 w-4" />
        </Button>
        {onExport && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onExport}
            disabled={exporting}
            className="h-9 w-9 md:h-8 md:w-8"
            title="Download as image"
          >
            <Download className={cn('h-4 w-4', exporting && 'animate-pulse')} />
          </Button>
        )}
        {onDuplicate && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onDuplicate}
            disabled={duplicating}
            className="h-9 w-9 md:h-8 md:w-8"
            title="Duplicate dashboard"
          >
            <Copy className="h-4 w-4" />
          </Button>
        )}
        {refreshLabel && !refreshing && (
          <span className="text-xs text-muted-foreground hidden sm:inline" title={lastRefreshedAt?.toLocaleTimeString()}>
            Updated {refreshLabel}
          </span>
        )}
        <Button
          variant="ghost"
          size="icon"
          onClick={onRefresh}
          className="h-9 w-9 md:h-8 md:w-8"
          disabled={refreshing || !canRefresh}
          title={canRefresh ? 'Refresh data' : 'Snapshot only: refreshing is unavailable in this view'}
          aria-label="Refresh data"
        >
          <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
        </Button>
        {dashboard.certified_by && staleReasons.length > 0 && isOwner && onRequestCertification && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onRequestCertification}
            disabled={!canRequestCertification || certificationBusy}
            className="h-9 md:h-8 gap-1.5 text-xs"
            title={
              certificationBusy
                ? 'Wait for the current chat run to finish'
                : 'Review this dashboard again, then renew its certification'
            }
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Re-certify
          </Button>
        )}
        {dashboard.certified_by ? (
          (isOwner || isAdminUser) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleUncertify}
              disabled={certifying}
              className="h-9 md:h-8 gap-1.5 text-xs"
              title="Remove certification"
            >
              <ShieldOff className="h-3.5 w-3.5" />
              Uncertify
            </Button>
          )
        ) : (
          isOwner && onRequestCertification && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onRequestCertification}
              disabled={!canRequestCertification || certificationBusy}
              className="h-9 md:h-8 gap-1.5 text-xs"
              title={
                !canRequestCertification
                  ? 'Add a widget before requesting certification'
                  : certificationBusy
                    ? 'Wait for the current chat run to finish'
                    : 'Review this dashboard against the data team\'s standards, then certify and publish it'
              }
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Certify
            </Button>
          )
        )}
        {canEdit && onShowHistory && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onShowHistory}
            className="h-9 w-9 md:h-8 md:w-8"
            title="Version history"
          >
            <History className="h-4 w-4" />
          </Button>
        )}
        {canEdit && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onToggleChat}
            className="h-9 w-9 md:h-8 md:w-8"
            title={chatOpen ? 'Hide chat panel' : 'Show chat panel'}
            aria-label={chatOpen ? 'Hide chat panel' : 'Show chat panel'}
          >
            {chatOpen ? (
              <MessageSquareOff className="h-4 w-4" />
            ) : (
              <MessageSquare className="h-4 w-4" />
            )}
          </Button>
        )}
      </div>
    </div>
  );
}
