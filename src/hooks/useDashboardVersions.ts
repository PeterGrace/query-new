'use client';

import { useCallback, useEffect, useState } from 'react';
import type { DashboardVersionListItem } from '@/lib/dashboard/version-author';
import type { PortabilityWarning } from '@/lib/dashboards/portable';

export interface UseDashboardVersionsResult {
  versions: DashboardVersionListItem[];
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
  /** The restore's warnings (widgets left unbound from their connection), or the reason it failed. */
  restore: (versionId: string) => Promise<PortabilityWarning[] | RestoreFailure>;
}

export interface RestoreFailure {
  error: string;
}

const RESTORE_FAILED = 'Could not restore version';

export function useDashboardVersions(dashboardId: string, enabled: boolean): UseDashboardVersionsResult {
  const [versions, setVersions] = useState<DashboardVersionListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/dashboards/${dashboardId}/versions`);
      if (!res.ok) {
        throw new Error('Failed to load versions');
      }
      const data = (await res.json()) as DashboardVersionListItem[];
      setVersions(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load versions');
    } finally {
      setLoading(false);
    }
  }, [dashboardId, enabled]);

  useEffect(() => {
    if (enabled) {
      void refetch();
    }
  }, [enabled, refetch]);

  const restore = useCallback(async (versionId: string): Promise<PortabilityWarning[] | RestoreFailure> => {
    try {
      const res = await fetch(`/api/dashboards/${dashboardId}/versions/${versionId}/restore`, {
        method: 'POST',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: unknown };
        return { error: typeof body.error === 'string' && body.error ? body.error : RESTORE_FAILED };
      }
      const data = (await res.json().catch(() => ({}))) as { warnings?: unknown };
      await refetch();
      return Array.isArray(data.warnings) ? (data.warnings as PortabilityWarning[]) : [];
    } catch {
      return { error: RESTORE_FAILED };
    }
  }, [dashboardId, refetch]);

  return { versions, loading, error, refetch, restore };
}
