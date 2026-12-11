import type { DraftKind } from '@/lib/onboarding/types';

/**
 * Starts a draft: an onboarding or refresh draft from the warehouse
 * (POST /api/admin/onboarding/drafts), or one from an uploaded dbt manifest
 * (POST /api/admin/onboarding/manifest). The response as the routes give it:
 * 202 { id }, or 409 { error, id } while another draft runs.
 */
export function startDraft(kind: DraftKind, file?: File): Promise<Response> {
  if (file) {
    const form = new FormData();
    form.set('file', file);
    return fetch('/api/admin/onboarding/manifest', { method: 'POST', body: form });
  }
  return fetch('/api/admin/onboarding/drafts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind }),
  });
}
