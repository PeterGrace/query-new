'use client';

import { useCallback, useEffect, useState } from 'react';
import { LabelSummary } from '@/types';

/**
 * The shared label catalog — every label in the workspace, with usage counts and
 * a `can_manage` flag for the current user.
 *
 * The catalog is small (labels are org-wide and deliberately few) so it is
 * fetched whole and filtered client-side; `refresh` re-pulls it after a create,
 * rename, or delete.
 */
export function useLabelCatalog(options: { enabled?: boolean } = {}) {
  const { enabled = true } = options;
  const [labels, setLabels] = useState<LabelSummary[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/labels');
      if (!res.ok) throw new Error('Failed to load labels');
      const data: { labels: LabelSummary[] } = await res.json();
      setLabels(data.labels ?? []);
      setError(null);
    } catch {
      setError('Could not load labels');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) refresh();
  }, [enabled, refresh]);

  return { labels, loading, error, refresh, setLabels };
}
