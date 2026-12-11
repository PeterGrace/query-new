// Settings' tabs, in display order. The open tab lives in the URL (?tab=), so
// a sub-page's back link and the browser's Back button return to the tab the
// sub-page was opened from rather than to the first one.

export const SETTINGS_TABS = ['account', 'organization', 'appearance', 'behavior', 'integrations', 'data'] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number];

/** The Settings URL with `tab` open; the first tab is the bare /settings. */
export function settingsHref(tab: SettingsTabId): string {
  return tab === SETTINGS_TABS[0] ? '/settings' : `/settings?tab=${tab}`;
}
