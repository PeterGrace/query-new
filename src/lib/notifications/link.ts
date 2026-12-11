// Where a notification opens in the app. Shared by the notifications API (which
// decides the link) and the bell (which follows it), so both apply one rule.

/**
 * Whether a link is a same-origin path: it starts with "/" and not "//" or
 * "/\\", which browsers read as another host. Tabs and newlines are ignored
 * first because URL parsing drops them ("/\t/host" is "//host").
 */
export function isAppPath(link: string | null | undefined): link is string {
  return !!link?.startsWith('/') && !/^\/[/\\]/.test(link.replace(/[\t\n\r]/g, ''));
}

/** The scheduled queries page with one query's run history open. */
export function scheduledQueryHistoryPath(scheduledQueryId: string): string {
  return `/settings/scheduled-queries?history=${encodeURIComponent(scheduledQueryId)}`;
}

/**
 * The page a notification opens: its stored link when that is an app path,
 * otherwise its scheduled query's run history (threshold alerts and failed
 * runs, including ones stored before they had links), otherwise none.
 */
export function notificationLink(n: { link: string | null; scheduledQueryId: string | null }): string | null {
  if (isAppPath(n.link)) return n.link;
  if (n.scheduledQueryId) return scheduledQueryHistoryPath(n.scheduledQueryId);
  return null;
}
