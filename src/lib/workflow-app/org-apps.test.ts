import { describe, expect, it } from 'vitest';
import type { WorkflowSummary } from '@/types';
import { orgVisibleApps } from './org-apps';

const app = (name: string, visibility: WorkflowSummary['visibility'], updated_at: string) =>
  ({ id: name, name, visibility, updated_at }) as WorkflowSummary;

describe('orgVisibleApps', () => {
  it("lists every org-visible app, the user's own and shared ones included, newest first", () => {
    const names = orgVisibleApps({
      own: [app('mine-org', 'org', '2026-11-03'), app('mine-private', 'private', '2026-11-09'), app('mine-link', 'link', '2026-11-09')],
      shared: [app('shared-org', 'org', '2026-11-05'), app('shared-private', 'private', '2026-11-09')],
      public: [app('team', 'org', '2026-11-04')],
    }).map((a) => a.name);
    expect(names).toEqual(['shared-org', 'team', 'mine-org']);
  });

  it('copes with missing lists', () => {
    expect(orgVisibleApps({})).toEqual([]);
  });
});
