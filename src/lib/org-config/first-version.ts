// What the admin settings say while nothing is stored. An install's first
// version is saved from Company & sign-in: it becomes the stored sign-in
// policy, so it has to say who may sign in. Every other page points there.
// Pure, so client components can import it.

export const COMPANY_SETTINGS_PATH = '/settings/admin/company';
/** Settings → Admin → Databases, the setup step after Company & sign-in. */
export const DATABASES_SETTINGS_PATH = '/settings/admin/databases';

/** The 409 of a settings save with nothing stored. `then` = what the page does, e.g. "edit branding here". */
export function saveCompanyFirst(then: string): string {
  return `No org config is saved yet. Save Settings → Admin → Company & sign-in first, then ${then}.`;
}
