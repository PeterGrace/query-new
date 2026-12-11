interface LabelUsageCounts {
  session_count: number;
  dashboard_count: number;
  paper_count: number;
}

/** Where a label is used, naming only the kinds it is on: "3 conversations · 1 dashboard", or "—" when unused. */
export function labelUsageSummary(label: LabelUsageCounts): string {
  const parts = (
    [
      [label.session_count, 'conversation'],
      [label.dashboard_count, 'dashboard'],
      [label.paper_count, 'paper'],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, noun]) => `${count} ${noun}${count === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' · ') : '—';
}
